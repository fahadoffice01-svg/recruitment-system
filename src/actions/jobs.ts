"use server";

import { updateTag } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { notifyApprovalNeeded } from "@/lib/notify";
import { DEPARTMENTS_TAG, JOBS_TAG, makeSlug } from "@/lib/jobs";
import { inTransaction } from "@/lib/transaction";
import { JOB_APPROVERS, JOB_EDITORS, canApproveJobs } from "@/lib/roles";
import { departmentSchema, jobSchema } from "@/lib/validation";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import type { JobStatus } from "@/generated/prisma/enums";

export type JobFormState = { error?: string; field?: string } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

function parseList(raw: FormDataEntryValue | null): unknown {
  try {
    return JSON.parse(String(raw ?? "[]"));
  } catch {
    return null;
  }
}

export async function saveJobAction(
  _prev: JobFormState,
  formData: FormData,
): Promise<JobFormState> {
  const locale = localeFrom(formData);
  const user = await requireRole(locale, JOB_EDITORS);
  const jobId = String(formData.get("jobId") ?? "") || null;

  const parsed = jobSchema.safeParse({
    titleAr: formData.get("titleAr"),
    titleEn: formData.get("titleEn"),
    descriptionAr: formData.get("descriptionAr"),
    descriptionEn: formData.get("descriptionEn"),
    requirementsAr: formData.get("requirementsAr"),
    requirementsEn: formData.get("requirementsEn"),
    location: formData.get("location"),
    departmentId: formData.get("departmentId"),
    employmentType: formData.get("employmentType"),
    workplaceType: formData.get("workplaceType"),
    minExperience: formData.get("minExperience"),
    salaryMin: formData.get("salaryMin"),
    salaryMax: formData.get("salaryMax"),
    showSalary: formData.get("showSalary"),
    closesAt: formData.get("closesAt"),
    stageTemplateId: formData.get("stageTemplateId"),
    questions: parseList(formData.get("questions")),
    criteria: parseList(formData.get("criteria")),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.map(String).join(".");
    const known = ["salaryRange", "choiceNeedsOptions", "knockoutNeedsAnswer", "criterionDuplicate"];
    return {
      error: known.includes(issue?.message ?? "") ? issue!.message : "invalidField",
      field,
    };
  }
  const { questions, criteria, closesAt, departmentId, stageTemplateId, ...fields } = parsed.data;

  if (departmentId) {
    const dept = await db.department.findUnique({ where: { id: departmentId }, select: { id: true } });
    if (!dept) return { error: "invalidField", field: "departmentId" };
  }

  // الوظيفة الجديدة بلا اختيار تأخذ القالب الافتراضي، والقائمة بلا اختيار تبقي مراحلها
  const template =
    stageTemplateId || !jobId
      ? await db.stageTemplate.findFirst({
          where: stageTemplateId ? { id: stageTemplateId } : { isDefault: true },
          select: { stages: { orderBy: { order: "asc" }, select: { nameAr: true, nameEn: true, order: true, kind: true } } },
        })
      : null;
  if ((stageTemplateId || !jobId) && !template) return { error: "templateMissing" };

  const data = {
    ...fields,
    departmentId: departmentId ?? null,
    requirementsAr: fields.requirementsAr ?? null,
    requirementsEn: fields.requirementsEn ?? null,
    minExperience: fields.minExperience ?? null,
    salaryMin: fields.salaryMin ?? null,
    salaryMax: fields.salaryMax ?? null,
    closesAt: closesAt ? new Date(`${closesAt}T23:59:59Z`) : null,
  };
  const questionRows = questions.map((q, order) => ({ ...q, order }));
  const criterionRows = criteria.map((c, order) => ({ ...c, order }));

  let id: string;
  if (jobId) {
    const existing = await db.job.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        criteria: { orderBy: { order: "asc" }, select: { nameAr: true, nameEn: true } },
      },
    });
    if (!existing) return { error: "notFound" };
    // تُستبدل المعايير عند تغيّرها فقط، حتى لا يفشل تقييم مفتوح بسبب تعديل آخر في الوظيفة.
    // التقييمات السابقة تحتفظ بأسماء معاييرها ودرجاتها
    const criteriaChanged = JSON.stringify(existing.criteria.map((c) => [c.nameAr, c.nameEn])) !== JSON.stringify(criteria.map((c) => [c.nameAr, c.nameEn]));

    const saved = await inTransaction(async (tx) => {
      // قفل الوظيفة يؤخر أي طلب جديد حتى تنتهي المعاملة، فلا يصل طلب إلى مرحلة تُستبدل الآن
      await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${jobId} FOR UPDATE`;
      const applications = await tx.application.count({ where: { jobId } });
      if (template && applications > 0) return false;
      await tx.job.update({ where: { id: jobId }, data });
      if (template) {
        await tx.pipelineStage.deleteMany({ where: { jobId } });
        await tx.pipelineStage.createMany({ data: template.stages.map((s) => ({ ...s, jobId })) });
      }
      // أسئلة الفرز تُقفل بعد وصول أول طلب، حتى لا تختلف الإجابات عن الأسئلة
      if (applications === 0) {
        await tx.screeningQuestion.deleteMany({ where: { jobId } });
        if (questionRows.length) {
          await tx.screeningQuestion.createMany({
            data: questionRows.map((q) => ({ ...q, jobId })),
          });
        }
      }
      if (criteriaChanged) {
        await tx.jobCriterion.deleteMany({ where: { jobId } });
        await tx.jobCriterion.createMany({ data: criterionRows.map((c) => ({ ...c, jobId })) });
      }
      return true;
    });
    if (!saved) return { error: "stagesLocked" };
    id = jobId;
    await logActivity({ actorId: user.id, action: "job.updated", entityType: "Job", entityId: id });
  } else {
    const job = await db.job.create({
      data: {
        ...data,
        slug: makeSlug(fields.titleEn),
        createdById: user.id,
        stages: { create: template!.stages },
        questions: { create: questionRows },
        criteria: { create: criterionRows },
      },
      select: { id: true },
    });
    id = job.id;
    await logActivity({ actorId: user.id, action: "job.created", entityType: "Job", entityId: id });
  }

  updateTag(JOBS_TAG);
  return redirect({ href: `/dashboard/jobs/${id}`, locale });
}

type Transition = "submit" | "approve" | "reject" | "close" | "reopen";

const TRANSITIONS: Record<
  Transition,
  { from: JobStatus[]; to: JobStatus; approverOnly: boolean }
> = {
  submit: { from: ["DRAFT"], to: "PENDING_APPROVAL", approverOnly: false },
  approve: { from: ["DRAFT", "PENDING_APPROVAL"], to: "PUBLISHED", approverOnly: true },
  reject: { from: ["PENDING_APPROVAL"], to: "DRAFT", approverOnly: true },
  close: { from: ["PUBLISHED"], to: "CLOSED", approverOnly: true },
  reopen: { from: ["CLOSED"], to: "PUBLISHED", approverOnly: true },
};

export async function changeJobStatusAction(formData: FormData) {
  const locale = localeFrom(formData);
  const user = await requireRole(locale, JOB_EDITORS);
  const jobId = String(formData.get("jobId") ?? "");
  const transition = String(formData.get("transition") ?? "") as Transition;
  const rule = TRANSITIONS[transition];
  if (!rule || !jobId) return;
  if (rule.approverOnly && !canApproveJobs(user.role)) return;

  const job = await db.job.findUnique({
    where: { id: jobId },
    select: { status: true, publishedAt: true },
  });
  if (!job || !rule.from.includes(job.status)) return;

  const changed = await db.job.updateMany({
    where: { id: jobId, status: job.status },
    data: {
      status: rule.to,
      ...(rule.to === "PUBLISHED" && !job.publishedAt ? { publishedAt: new Date() } : {}),
    },
  });
  // غيّرها مستخدم آخر في اللحظة نفسها
  if (changed.count !== 1) return;
  await logActivity({
    actorId: user.id,
    action: `job.${transition}`,
    entityType: "Job",
    entityId: jobId,
    metadata: { from: job.status, to: rule.to },
  });
  if (transition === "submit") await notifyApprovalNeeded("job", jobId, user.id);
  updateTag(JOBS_TAG);
}

export async function createDepartmentAction(
  _prev: JobFormState,
  formData: FormData,
): Promise<JobFormState & { ok?: boolean }> {
  const locale = localeFrom(formData);
  const user = await requireRole(locale, JOB_APPROVERS);
  const parsed = departmentSchema.safeParse({
    nameAr: formData.get("nameAr"),
    nameEn: formData.get("nameEn"),
  });
  if (!parsed.success) return { error: "invalidField" };

  const dept = await db.department.create({ data: parsed.data });
  await logActivity({
    actorId: user.id,
    action: "department.created",
    entityType: "Department",
    entityId: dept.id,
  });
  updateTag(DEPARTMENTS_TAG);
  return { ok: true };
}
