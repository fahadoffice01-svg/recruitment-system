"use server";

import { revalidatePath, updateTag } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireGroup, requireScoped, requireSettings } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { executeRun, runAutomations } from "@/lib/automation";
import { AUTOMATION_RULES, isRuleKey, isValidParam } from "@/lib/automation-rules";
import { JOBS_TAG } from "@/lib/jobs";
import { JOB_APPROVERS, JOB_EDITORS } from "@/lib/roles";
import { routing } from "@/i18n/routing";
import type { Prisma } from "@/generated/prisma/client";
import type { AutomationMode } from "@/generated/prisma/enums";

export type AutomationState = { error?: string; ok?: boolean; done?: number } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

function refresh() {
  updateTag(JOBS_TAG);
  revalidatePath("/[locale]/dashboard", "layout");
}

/** المعلّق سُجل بالإعداد السابق، فيُعاد تسجيله بالجديد في الدورة التالية. تعديل المجموعة لا يمس شركة لها إعداد يخصها */
const dropPending = (key: string, job: Prisma.JobWhereInput) => db.automationRun.deleteMany({ where: { ruleKey: key, status: { in: ["SUGGESTED", "SCHEDULED"] }, job } });

/** حفظ وضع قاعدة وإعداداتها، للمجموعة أو لشركة */
export async function saveRuleAction(_prev: AutomationState, formData: FormData): Promise<AutomationState> {
  const { user, companyId } = await requireSettings(localeFrom(formData), JOB_APPROVERS, formData);
  const key = String(formData.get("key") ?? "");
  if (!isRuleKey(key)) return { error: "invalid" };
  const rule = AUTOMATION_RULES[key];
  const mode = String(formData.get("mode") ?? "") as AutomationMode;
  if (!(rule.modes as readonly AutomationMode[]).includes(mode)) return { error: "invalid" };
  const params: Record<string, number> = {};
  for (const [name, limits] of Object.entries(rule.params)) {
    const raw = String(formData.get(name) ?? "").trim();
    const value = raw === "" ? NaN : Number(raw);
    if (!isValidParam(limits, value)) return { error: "invalid" };
    params[name] = value;
  }
  await db.$transaction(
    companyId
      ? [db.companyAutomationRule.upsert({ where: { companyId_key: { companyId, key } }, update: { mode, params }, create: { companyId, key, mode, params } }), dropPending(key, { companyId })]
      : [db.automationRule.upsert({ where: { key }, update: { mode, params }, create: { key, mode, params } }), dropPending(key, { company: { automationRules: { none: { key } } } })],
  );
  await logActivity({ actorId: user.id, action: "automation.rule_saved", entityType: "AutomationRule", entityId: key, metadata: { companyId, mode, ...params } });
  refresh();
  return { ok: true };
}

/** حذف إعداد الشركة لقاعدة، فترجع إلى إعداد المجموعة */
export async function inheritRuleAction(formData: FormData) {
  const { user, companyId } = await requireSettings(localeFrom(formData), JOB_APPROVERS, formData);
  const key = String(formData.get("key") ?? "");
  if (!companyId) return;
  const [removed] = await db.$transaction([db.companyAutomationRule.deleteMany({ where: { companyId, key } }), dropPending(key, { companyId })]);
  if (!removed.count) return;
  await logActivity({ actorId: user.id, action: "automation.rule_inherited", entityType: "AutomationRule", entityId: key, metadata: { companyId } });
  refresh();
}

/** إيقاف كل الأتمتة أو استئنافها */
export async function setAutomationPausedAction(formData: FormData) {
  const user = await requireGroup(localeFrom(formData), JOB_APPROVERS);
  const paused = formData.get("paused") === "true";
  await db.automationControl.upsert({ where: { id: 1 }, update: { paused }, create: { id: 1, paused } });
  await logActivity({ actorId: user.id, action: paused ? "automation.paused" : "automation.resumed", entityType: "System", entityId: "automation" });
  refresh();
}

/** فحص فوري بدل انتظار الدورة التالية */
export async function runNowAction(_prev: AutomationState, formData: FormData): Promise<AutomationState> {
  await requireGroup(localeFrom(formData), JOB_APPROVERS);
  const { paused, done } = await runAutomations();
  refresh();
  return paused ? { error: "paused" } : { ok: true, done };
}

/** قرار الموظف في إجراء مقترح أو مجدول: تنفيذه الآن أو إيقافه */
export async function decideAutomationAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), JOB_APPROVERS, formData);
  const id = String(formData.get("runId") ?? "");
  // قرارات المرشحين لها إجراؤها أدناه
  const run = await db.automationRun.findFirst({ where: { id, applicationId: null }, select: { id: true } });
  if (run && formData.get("decision") === "execute") await executeRun(id, user.id);
  else if (run) await dismissRun(id, user.id);
  refresh();
}

/** دعوة جاهزة بعد قبول المدير المباشر: يقررها أي عضو في فريق التوظيف */
export async function decideInviteAction(_prev: AutomationState, formData: FormData): Promise<AutomationState> {
  const user = await requireScoped(localeFrom(formData), JOB_EDITORS, formData);
  const id = String(formData.get("runId") ?? "");
  const run = await db.automationRun.findFirst({ where: { id, ruleKey: "invite_accepted" }, select: { id: true } });
  if (!run) return { error: "inviteNotSent" };
  if (formData.get("decision") === "send") {
    if (!(await executeRun(id, user.id))) return { error: "inviteNotSent" };
  } else {
    await dismissRun(id, user.id);
  }
  refresh();
  return { ok: true };
}

async function dismissRun(id: string, userId: string) {
  const stopped = await db.automationRun.updateMany({
    where: { id, status: { in: ["SUGGESTED", "SCHEDULED"] } },
    data: { status: "DISMISSED", finishedAt: new Date(), decidedById: userId },
  });
  if (stopped.count === 1) await logActivity({ actorId: userId, action: "automation.dismissed", entityType: "AutomationRun", entityId: id });
}
