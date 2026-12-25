"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireScoped, requireSettings } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { dismissCustomRuns, executeCustomRuns } from "@/lib/custom-automation";
import { MAX_CUSTOM_RULES, customRuleSchema } from "@/lib/custom-rules";
import { JOB_APPROVERS, JOB_EDITORS } from "@/lib/roles";
import { cleanSource } from "@/lib/source";
import { inTransaction } from "@/lib/transaction";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import type { Prisma } from "@/generated/prisma/client";

export type CustomRuleState = { error?: "invalid" | "ruleChanged" | "tooManyRules" | "ruleSource"; ok?: boolean } | undefined;
export type SuggestionState = { error?: "suggestionsEmpty"; done?: number; skipped?: number; dismissed?: number } | undefined;

const MAX_DECISIONS = 100;

const str = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();
const num = (formData: FormData, key: string) => (str(formData, key) === "" ? undefined : Number(str(formData, key)));

function localeFrom(formData: FormData) {
  const value = str(formData, "locale");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

function versionFrom(formData: FormData): Date | null {
  const date = new Date(str(formData, "version"));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** companyId نطاق من يعدّل: موظف الشركة لا يمس قاعدة المجموعة ولا قاعدة شركة أخرى. تعديل قاعدة لم تتغير منذ عُرضت، وحذف ما ينتظر من اقتراحاتها لأنه سُجل بحالها السابق */
function updateRule(id: string, companyId: string | null, version: Date, data: Prisma.CustomRuleUncheckedUpdateManyInput) {
  return inTransaction(async (tx) => {
    const { count } = await tx.customRule.updateMany({ where: { id, ...(companyId ? { companyId } : {}), updatedAt: version, archivedAt: null }, data });
    if (count !== 1) return false;
    await tx.automationRun.deleteMany({ where: { customRuleId: id, status: { in: ["SUGGESTED", "SCHEDULED"] } } });
    return true;
  });
}

/** إنشاء قاعدة أو تعديلها. تُحفظ متوقفة دائمًا، وتُفعَّل بعد رؤية نتيجة تجربتها */
export async function saveCustomRuleAction(_prev: CustomRuleState, formData: FormData): Promise<CustomRuleState> {
  const locale = localeFrom(formData);
  const { user, companyId } = await requireSettings(locale, JOB_APPROVERS, formData);
  const source = str(formData, "source");
  if (source && !cleanSource(source)) return { error: "ruleSource" };
  const event = str(formData, "event");
  const action = str(formData, "action");
  const parsed = customRuleSchema.safeParse({
    nameAr: str(formData, "nameAr"),
    nameEn: str(formData, "nameEn"),
    event,
    waitDays: num(formData, "waitDays") ?? null,
    conditions: {
      departmentId: str(formData, "departmentId") || undefined,
      source: cleanSource(source) ?? undefined,
      minScore: num(formData, "minScore"),
      minYears: num(formData, "minYears"),
      stageKind: str(formData, "stageKind") || undefined,
      minInterview: num(formData, "minInterview"),
    },
    action,
    tag: str(formData, "tag").replace(/\s+/g, " ") || null,
    mode: str(formData, "mode"),
  });
  if (!parsed.success) return { error: "invalid" };
  const { departmentId } = parsed.data.conditions;
  let id = str(formData, "ruleId");
  // شركة القاعدة تُحدد عند إنشائها ولا تتغير
  const ruleCompany = id ? (await db.customRule.findUnique({ where: { id }, select: { companyId: true } }))?.companyId : companyId;
  if (departmentId && !(await db.department.count({ where: { id: departmentId, ...(ruleCompany ? { companyId: ruleCompany } : {}) } }))) return { error: "invalid" };

  if (id) {
    const version = versionFrom(formData);
    if (!version || !(await updateRule(id, user.companyId, version, { ...parsed.data, active: false, since: null, revision: { increment: 1 } }))) return { error: "ruleChanged" };
  } else {
    if ((await db.customRule.count({ where: { companyId, archivedAt: null } })) >= MAX_CUSTOM_RULES) return { error: "tooManyRules" };
    ({ id } = await db.customRule.create({ data: { ...parsed.data, companyId, createdById: user.id }, select: { id: true } }));
  }
  await logActivity({ actorId: user.id, action: "automation.custom_saved", entityType: "CustomRule", entityId: id, metadata: parsed.data });
  revalidatePath("/[locale]/dashboard", "layout");
  if (!str(formData, "ruleId")) redirect({ href: `/dashboard/settings/automation/custom/${id}`, locale });
  return { ok: true };
}

/** تفعيل القاعدة التي رأى المدير تجربتها، أو إيقافها، أو حذفها مع بقاء سجلها */
export async function setCustomRuleAction(_prev: CustomRuleState, formData: FormData): Promise<CustomRuleState> {
  const locale = localeFrom(formData);
  const { user, companyId } = await requireSettings(locale, JOB_APPROVERS, formData);
  const id = str(formData, "ruleId");
  const version = versionFrom(formData);
  const change = str(formData, "change");
  const now = new Date();
  const data = {
    activateNew: { active: true, since: now },
    activateAll: { active: true, since: null },
    stop: { active: false },
    archive: { active: false, archivedAt: now },
  }[change];
  if (!version || !data || !(await updateRule(id, user.companyId, version, data))) return { error: "ruleChanged" };
  await logActivity({ actorId: user.id, action: `automation.custom_${data.active ? "activated" : change === "stop" ? "stopped" : "archived"}`, entityType: "CustomRule", entityId: id, metadata: { change } });
  revalidatePath("/[locale]/dashboard", "layout");
  if (change === "archive") redirect({ href: `/dashboard/settings/automation${companyId ? `?company=${companyId}` : ""}`, locale });
  return { ok: true };
}

/** قرار فريق التوظيف في اقتراحات قواعد الشركة، واحدًا أو مجموعة */
export async function decideSuggestionsAction(_prev: SuggestionState, formData: FormData): Promise<SuggestionState> {
  const user = await requireScoped(localeFrom(formData), JOB_EDITORS, formData);
  const ids = [...new Set(formData.getAll("runIds").map(String))].filter(Boolean).slice(0, MAX_DECISIONS);
  if (!ids.length) return { error: "suggestionsEmpty" };
  const execute = formData.get("decision") === "execute";
  const count = execute ? await executeCustomRuns(ids, user.id) : await dismissCustomRuns(ids, user.id);
  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
  return execute ? { done: count, skipped: ids.length - count } : { dismissed: count };
}
