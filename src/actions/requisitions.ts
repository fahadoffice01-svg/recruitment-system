"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { jobFacts, pendingApproval, startApproval } from "@/lib/approvals";
import { companyArchived, companyFor } from "@/lib/companies";
import { stageRowsFor } from "@/lib/job-admin";
import { makeSlug } from "@/lib/jobs";
import { notifyApprovalStep } from "@/lib/notify";
import { utcToZonedLocal } from "@/lib/pipeline";
import { STAFF_ROLES, can } from "@/lib/roles";
import { staffOf } from "@/lib/scope";
import { requireScoped } from "@/lib/scope-guard";
import { inTransaction } from "@/lib/transaction";
import { requisitionSchema } from "@/lib/validation";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

export type RequisitionState = { error?: string; field?: string } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

/** طلب احتياج جديد، أو تعديل طلب رُفض أو سُحب. الحفظ يرسله إلى المعتمدين مباشرة */
export async function saveRequisitionAction(_prev: RequisitionState, formData: FormData): Promise<RequisitionState> {
  const locale = localeFrom(formData);
  const user = await requireScoped(locale, STAFF_ROLES, formData);
  const jobId = String(formData.get("jobId") ?? "") || null;

  const parsed = requisitionSchema.safeParse({ ...Object.fromEntries(formData), otherLocations: formData.getAll("otherLocations") });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return issue?.message === "salaryRange" ? { error: "salaryRange" } : { error: "invalidField", field: String(issue?.path[0] ?? "") };
  }
  const { companyId: chosenCompany, reason, justification, neededBy, ...fields } = parsed.data;
  if (neededBy < utcToZonedLocal(new Date()).slice(0, 10)) return { error: "neededByPast" };

  const companyId = await companyFor(user, chosenCompany);
  if (!companyId) return { error: "invalidField", field: "companyId" };
  if (fields.departmentId && !(await db.department.count({ where: { id: fields.departmentId, companyId } }))) return { error: "invalidField", field: "departmentId" };
  const manager = await db.user.count({ where: { id: fields.hiringManagerId, isActive: true, role: { in: [...STAFF_ROLES] }, ...staffOf(companyId) } });
  if (!manager) return { error: "invalidField", field: "hiringManagerId" };
  const stages = await stageRowsFor(companyId);
  if (!stages) return { error: "templateMissing" };

  const data = { ...fields, companyId, departmentId: fields.departmentId ?? null, salaryMin: fields.salaryMin ?? null, salaryMax: fields.salaryMax ?? null };
  const request = { reason, justification, neededBy: new Date(`${neededBy}T00:00:00Z`) };
  const seen = new Date(String(formData.get("version") ?? ""));
  if (jobId && Number.isNaN(seen.getTime())) return { error: "changed" };

  let id = jobId ?? "";
  let requestId: string | null = null;
  let error = "changed";
  const saved = await inTransaction(async (tx) => {
    if (jobId) await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${jobId} FOR UPDATE`;
    if (await companyArchived(tx, companyId)) {
      error = "companyArchived";
      return false;
    }
    if (jobId) {
      // صاحب الطلب وحده يعدّله، وما ينتظر الاعتماد يُسحب أولًا
      const open = await tx.job.count({ where: { id: jobId, status: "REQUESTED", createdById: user.id, requisition: { updatedAt: seen } } });
      if (!open || (await pendingApproval({ kind: "JOB", jobId }, tx))) return false;
      await tx.pipelineStage.deleteMany({ where: { jobId } });
      await tx.job.update({ where: { id: jobId }, data: { ...data, stages: { create: stages }, requisition: { update: request } } });
    } else {
      const job = await tx.job.create({
        data: { ...data, status: "REQUESTED", slug: makeSlug(fields.titleEn), descriptionAr: "", descriptionEn: "", createdById: user.id, stages: { create: stages }, requisition: { create: request } },
        select: { id: true },
      });
      id = job.id;
    }
    const started = await startApproval(tx, { kind: "JOB", jobId: id }, jobFacts(data), data.hiringManagerId, user.id, { always: true });
    if ("error" in started) return false;
    requestId = started.requestId;
    return true;
  });
  if (!saved) return { error };

  await logActivity({ actorId: user.id, action: jobId ? "requisition.resubmitted" : "requisition.submitted", entityType: "Job", entityId: id });
  if (requestId) await notifyApprovalStep(requestId, "requested");
  revalidatePath("/[locale]/dashboard", "layout");
  return redirect({ href: `/dashboard/requisitions/${id}`, locale });
}

/** سحب طلب: لصاحبه وهو ينتظر الاعتماد أو بعد إعادته. ومن يعتمد الوظائف يسحب ما أُعيد ولم يتابعه صاحبه */
export async function withdrawRequisitionAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), STAFF_ROLES, formData);
  const jobId = String(formData.get("jobId") ?? "");
  const withdrawn = await inTransaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${jobId} FOR UPDATE`;
    const job = await tx.job.findFirst({ where: { id: jobId, status: "REQUESTED" }, select: { createdById: true, approvals: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true } } } });
    const last = job?.approvals[0];
    if (!last || last.status === "CANCELLED") return false;
    if (job.createdById !== user.id && !(last.status === "REJECTED" && can(user, "jobs.approve"))) return false;
    // الخطوات تبقى بقراراتها وأسبابها
    await tx.approvalRequest.update({ where: { id: last.id }, data: { status: "CANCELLED", decidedAt: new Date() } });
    return true;
  });
  if (withdrawn) await logActivity({ actorId: user.id, action: "requisition.withdrawn", entityType: "Job", entityId: jobId });
  revalidatePath("/[locale]/dashboard", "layout");
}
