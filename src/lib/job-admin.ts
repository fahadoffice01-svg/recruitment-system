import "server-only";
import { db } from "@/lib/db";
import { STAFF_ROLES } from "@/lib/roles";
import type { CurrentUser } from "@/lib/dal";
import { utcToZonedLocal } from "@/lib/pipeline";
import { parseRequirements } from "@/lib/requirement-rules";
import { jobScope, staffOf } from "@/lib/scope";
import type { JobFormValues } from "@/components/jobs/job-form";

/** بيانات وظيفة لنموذج التعديل في لوحة التحكم (بدون تخزين مؤقت) */
export async function getJobForEdit(user: CurrentUser, id: string) {
  const job = await db.job.findFirst({
    where: { id, ...jobScope(user) },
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
    otherLocations: job.otherLocations,
    companyId: job.companyId,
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

/** مراحل وظيفة جديدة من قالب محدد، أو من القالب الافتراضي للشركة ثم للمجموعة. null إن لم يوجد القالب */
export async function stageRowsFor(companyId: string, templateId?: string) {
  const chosen = templateId ?? (await db.company.findUnique({ where: { id: companyId }, select: { stageTemplateId: true } }))?.stageTemplateId;
  const template = await db.stageTemplate.findFirst({
    where: chosen ? { id: chosen, OR: [{ companyId: null }, { companyId }] } : { isDefault: true },
    select: { stages: { orderBy: { order: "asc" }, select: { nameAr: true, nameEn: true, order: true, kind: true, requirements: true } } },
  });
  return template?.stages.map(({ requirements, ...s }) => ({ ...s, requirements: { create: parseRequirements(requirements).map((r, order) => ({ ...r, order })) } })) ?? null;
}

/** قوالب المراحل لنموذج الوظيفة: قوالب المجموعة والشركات ضمن نطاق الموظف. وافتراضي المجموعة أولًا، وdefaultFor الشركات التي اختارت القالب */
export async function stageTemplateOptions(user: Pick<CurrentUser, "companyId">, locale: string) {
  const rows = await db.stageTemplate.findMany({
    where: user.companyId ? { OR: [{ companyId: null }, { companyId: user.companyId }] } : {},
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    include: { stages: { orderBy: { order: "asc" } }, defaultFor: { where: user.companyId ? { id: user.companyId } : {}, select: { id: true } } },
  });
  const name = (r: { nameAr: string; nameEn: string }) => (locale === "ar" ? r.nameAr : r.nameEn);
  return rows.map((r) => ({ id: r.id, name: name(r), companyId: r.companyId, defaultFor: r.defaultFor.map((c) => c.id), stages: r.stages.map(name) }));
}

/**
 * أقسام الشركات العاملة ضمن نطاق الموظف. withCompany يضيف اسم الشركة قبل القسم إن تعددت الشركات.
 * selected يبقى في القائمة ولو أُرشفت شركته، فلا يمحوه حفظ النموذج.
 */
export async function departmentOptions(user: Pick<CurrentUser, "companyId">, locale: string, { withCompany = false, selected = [] }: { withCompany?: boolean; selected?: (string | null | undefined)[] } = {}) {
  const rows = await db.department.findMany({
    where: { OR: [{ company: { archivedAt: null } }, { id: { in: selected.filter((id) => id != null) } }], ...(user.companyId ? { companyId: user.companyId } : {}) },
    orderBy: { nameEn: "asc" },
    include: { company: { select: { nameAr: true, nameEn: true } } },
  });
  const name = (r: { nameAr: string; nameEn: string }) => (locale === "ar" ? r.nameAr : r.nameEn);
  const several = withCompany && new Set(rows.map((d) => d.companyId)).size > 1;
  return rows
    .map((d) => ({ id: d.id, companyId: d.companyId, name: several ? `${name(d.company)} · ${name(d)}` : name(d) }))
    .sort((a, b) => (several ? a.name.localeCompare(b.name, locale) : 0));
}

/**
 * الموظفون النشطون، لاختيار مدير مباشر أو معتمد أو من ينوب. selected يبقى في القائمة ولو عُطّل حسابه.
 * companyId يقصرهم على من يعمل على وظائف تلك الشركة، وnull على من نطاقه المجموعة.
 */
export async function staffOptions({ selected, companyId }: { selected?: string | null; companyId?: string | null } = {}) {
  const rows = await db.user.findMany({
    where: { role: { in: [...STAFF_ROLES] }, OR: [{ isActive: true, ...(companyId === undefined ? {} : staffOf(companyId)) }, ...(selected ? [{ id: selected }] : [])] },
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true, companyId: true },
  });
  return rows.map((u) => ({ id: u.id, name: u.name ?? u.email, companyId: u.companyId }));
}
