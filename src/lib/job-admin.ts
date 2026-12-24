import "server-only";
import { db } from "@/lib/db";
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
    closesAt: job.closesAt ? job.closesAt.toISOString().slice(0, 10) : "",
    questions: job.questions.map((q) => ({
      textAr: q.textAr,
      textEn: q.textEn,
      type: q.type,
      options: q.options,
      requiredAnswer: q.requiredAnswer ?? undefined,
      isKnockout: q.isKnockout,
    })),
    criteria: job.criteria.map((c) => ({ nameAr: c.nameAr, nameEn: c.nameEn })),
  };
  return { values, applicationCount: job._count.applications };
}

export async function departmentOptions(locale: string) {
  const rows = await db.department.findMany({ orderBy: { nameEn: "asc" } });
  return rows.map((d) => ({ id: d.id, name: locale === "ar" ? d.nameAr : d.nameEn }));
}
