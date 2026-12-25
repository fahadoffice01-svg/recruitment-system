import "server-only";
import { db } from "@/lib/db";
import { STAFF_ROLES } from "@/lib/roles";
import { utcToZonedLocal } from "@/lib/pipeline";
import type { JobFormValues } from "@/components/jobs/job-form";

/** بيانات وظيفة لنموذج التعديل في لوحة التحكم (بدون تخزين مؤقت) */
export async function getJobForEdit(id: string) {
  const job = await db.job.findUnique({
    where: { id },
    include: {
      questions: { orderBy: { order: "asc" } },
      criteria: { orderBy: { order: "asc" } },
      _count: { select: { applications: true } },
    },
  });
  if (!job) return null;

  const values: JobFormValues = {
    id: job.id,
    titleAr: job.titleAr,
    titleEn: job.titleEn,
    descriptionAr: job.descriptionAr,
    descriptionEn: job.descriptionEn,
    requirementsAr: job.requirementsAr ?? "",
    requirementsEn: job.requirementsEn ?? "",
    location: job.location,
    departmentId: job.departmentId ?? "",
    employmentType: job.employmentType,
    workplaceType: job.workplaceType,
    minExperience: job.minExperience?.toString() ?? "",
    salaryMin: job.salaryMin?.toString() ?? "",
    salaryMax: job.salaryMax?.toString() ?? "",
    showSalary: job.showSalary,
    hiringManagerId: job.hiringManagerId ?? "",
    openings: job.openings?.toString() ?? "",
    publishAt: job.publishAt ? utcToZonedLocal(job.publishAt) : "",
    closesAt: job.closesAt ? utcToZonedLocal(job.closesAt).slice(0, 10) : "",
    interviewType: job.interviewType,
    interviewMinutes: job.interviewMinutes,
    interviewLocation: job.interviewLocation ?? "",
    interviewUrl: job.interviewUrl ?? "",
    questions: job.questions.map((q) => ({
      id: q.id,
      textAr: q.textAr,
      textEn: q.textEn,
      type: q.type,
      options: q.options,
      requiredAnswer: q.requiredAnswer ?? undefined,
      isKnockout: q.isKnockout,
      weight: q.weight,
    })),
    criteria: job.criteria.map((c) => ({ nameAr: c.nameAr, nameEn: c.nameEn, weight: c.weight })),
  };
  return { values, applicationCount: job._count.applications };
}

/** قوالب المراحل لنموذج الوظيفة، والافتراضي أولًا */
export async function stageTemplateOptions(locale: string) {
  const rows = await db.stageTemplate.findMany({
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    include: { stages: { orderBy: { order: "asc" } } },
  });
  const name = (r: { nameAr: string; nameEn: string }) => (locale === "ar" ? r.nameAr : r.nameEn);
  return rows.map((r) => ({ id: r.id, name: name(r), stages: r.stages.map(name) }));
}

export async function departmentOptions(locale: string) {
  const rows = await db.department.findMany({ orderBy: { nameEn: "asc" } });
  return rows.map((d) => ({ id: d.id, name: locale === "ar" ? d.nameAr : d.nameEn }));
}

/** الموظفون النشطون، لاختيار مدير مباشر أو معتمد أو من ينوب. selected يبقى في القائمة ولو عُطّل حسابه */
export async function staffOptions(selected?: string | null) {
  const rows = await db.user.findMany({
    where: { role: { in: [...STAFF_ROLES] }, OR: [{ isActive: true }, ...(selected ? [{ id: selected }] : [])] },
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true },
  });
  return rows.map((u) => ({ id: u.id, name: u.name ?? u.email }));
}
