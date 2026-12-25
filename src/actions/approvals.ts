"use server";

import { revalidatePath, updateTag } from "next/cache";
import { hasLocale } from "next-intl";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { decideStep } from "@/lib/approvals";
import { APPROVAL_KINDS, APPROVER_TYPES, MAX_APPROVAL_STEPS } from "@/lib/approval-policy";
import { JOBS_TAG } from "@/lib/jobs";
import { staffOf } from "@/lib/scope";
import { endOfZonedDay } from "@/lib/pipeline";
import { STAFF_ROLES } from "@/lib/roles";
import { inTransaction } from "@/lib/transaction";
import { routing } from "@/i18n/routing";

export type ApprovalState = { error?: string; ok?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const activeStaff = { isActive: true, role: { in: [...STAFF_ROLES] } };

/** قرار المعتمد في خطوته. السبب مطلوب عند الرفض */
export async function decideApprovalAction(_prev: ApprovalState, formData: FormData): Promise<ApprovalState> {
  const user = await requireRole(localeFrom(formData), STAFF_ROLES);
  const approve = formData.get("decision") === "approve";
  const comment = String(formData.get("comment") ?? "").trim().slice(0, 1000) || null;
  if (!approve && !comment) return { error: "commentRequired" };
  const { error } = await decideStep(user, String(formData.get("stepId") ?? ""), approve, comment);
  updateTag(JOBS_TAG);
  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
  return error ? { error } : { ok: true };
}

/** إنابة زميل يغطي نطاق الموظف نفسه في الاعتمادات حتى نهاية يوم محدد، أو إلغاؤها */
export async function saveDelegateAction(_prev: ApprovalState, formData: FormData): Promise<ApprovalState> {
  const user = await requireRole(localeFrom(formData), STAFF_ROLES);
  const delegateId = String(formData.get("delegateId") ?? "") || null;
  const until = endOfZonedDay(String(formData.get("until") ?? ""));
  if (delegateId) {
    if (!until || until < new Date()) return { error: "delegateDate" };
    const delegate = delegateId !== user.id && (await db.user.findFirst({ where: { id: delegateId, ...activeStaff, ...staffOf(user.companyId) }, select: { id: true } }));
    if (!delegate) return { error: "delegateInvalid" };
  }
  await db.user.update({ where: { id: user.id }, data: { delegateId, delegateUntil: delegateId ? until : null } });
  await logActivity({ actorId: user.id, action: delegateId ? "approval.delegated" : "approval.delegation_ended", entityType: "User", entityId: user.id, metadata: { delegateId } });
  revalidatePath("/[locale]/dashboard", "layout");
  return { ok: true };
}

const optionalMin = (max: number) => z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(1).max(max).nullable());

const policySchema = z.object({
  kind: z.enum(APPROVAL_KINDS),
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
  priority: z.coerce.number().int().min(1).max(999),
  companyId: z.preprocess((v) => v || null, z.string().max(50).nullable()),
  departmentId: z.preprocess((v) => v || null, z.string().max(50).nullable()),
  minSalary: optionalMin(10_000_000),
  minOpenings: optionalMin(1000),
  aboveRange: z.preprocess((v) => v === "on", z.boolean()),
  steps: z
    .array(z.object({ type: z.enum(APPROVER_TYPES), userId: z.string().max(50).nullable() }))
    .min(1)
    .max(MAX_APPROVAL_STEPS)
    .refine((steps) => steps.every((s) => (s.type === "USER") === !!s.userId)),
});

function parseSteps(raw: FormDataEntryValue | null): unknown {
  try {
    return JSON.parse(String(raw ?? ""));
  } catch {
    return null;
  }
}

/** إنشاء سلسلة أو تعديلها: لمدير النظام فقط. الطلبات الجارية تكمل بخطواتها الأصلية */
export async function savePolicyAction(_prev: ApprovalState, formData: FormData): Promise<ApprovalState> {
  const user = await requireRole(localeFrom(formData), ["ADMIN"]);
  const parsed = policySchema.safeParse({
    ...Object.fromEntries(["kind", "nameAr", "nameEn", "priority", "companyId", "departmentId", "minSalary", "minOpenings", "aboveRange"].map((k) => [k, formData.get(k)])),
    steps: parseSteps(formData.get("steps")),
  });
  if (!parsed.success) return { error: "policyInvalid" };
  const { steps, ...fields } = parsed.data;
  // نطاق الراتب يخص العروض وحدها
  const data = { ...fields, aboveRange: fields.kind === "OFFER" && fields.aboveRange };

  const userIds = [...new Set(steps.flatMap((s) => (s.userId ? [s.userId] : [])))];
  if ((await db.user.count({ where: { id: { in: userIds }, ...activeStaff } })) !== userIds.length) return { error: "approverInactive" };
  const { companyId, departmentId } = data;
  const department = departmentId ? await db.department.findUnique({ where: { id: departmentId }, select: { companyId: true } }) : null;
  if (departmentId && (!department || (companyId && department.companyId !== companyId))) return { error: "policyInvalid" };
  if (companyId && !(await db.company.count({ where: { id: companyId } }))) return { error: "policyInvalid" };
  // المعتمد يغطي كل ما تنطبق عليه السلسلة: موظف من شركتها، أو من نطاقه المجموعة
  const owner = department?.companyId ?? companyId;
  if ((await db.user.count({ where: { id: { in: userIds }, ...staffOf(owner) } })) !== userIds.length) return { error: "approverOutside" };
  // سلسلة القسم تعرف شركتها منه
  if (departmentId) data.companyId = null;

  const rows = steps.map((s, order) => ({ ...s, order }));
  let id = String(formData.get("policyId") ?? "");
  if (id) {
    const seen = new Date(String(formData.get("version") ?? ""));
    if (Number.isNaN(seen.getTime())) return { error: "policyChanged" };
    const saved = await inTransaction(async (tx) => {
      const claimed = await tx.approvalPolicy.updateMany({ where: { id, updatedAt: seen }, data });
      if (claimed.count !== 1) return false;
      await tx.approvalPolicyStep.deleteMany({ where: { policyId: id } });
      await tx.approvalPolicyStep.createMany({ data: rows.map((r) => ({ ...r, policyId: id })) });
      return true;
    });
    if (!saved) return { error: "policyChanged" };
  } else {
    ({ id } = await db.approvalPolicy.create({ data: { ...data, steps: { create: rows } }, select: { id: true } }));
  }
  await logActivity({ actorId: user.id, action: "approval_policy.saved", entityType: "ApprovalPolicy", entityId: id });
  revalidatePath("/[locale]/dashboard", "layout");
  return { ok: true };
}

export async function deletePolicyAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), ["ADMIN"]);
  const id = String(formData.get("policyId") ?? "");
  const deleted = await db.approvalPolicy.deleteMany({ where: { id } });
  if (deleted.count !== 1) return;
  await logActivity({ actorId: user.id, action: "approval_policy.deleted", entityType: "ApprovalPolicy", entityId: id });
  revalidatePath("/[locale]/dashboard", "layout");
}
