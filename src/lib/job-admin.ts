import "server-only";
import { db } from "@/lib/db";
import { getFormatter, getTranslations } from "next-intl/server";
import { companyOptions } from "@/lib/companies";
import { JOB_VIEWERS, STAFF_ROLES, allows } from "@/lib/roles";
import type { CurrentUser } from "@/lib/dal";
import { utcToZonedLocal } from "@/lib/pipeline";
import { parseRequirements } from "@/lib/requirement-rules";
import { jobScope, staffOf } from "@/lib/scope";
import { searchJobs } from "@/lib/search";
import { invitableJob } from "@/lib/talent-pool";
import type { JobFormValues } from "@/components/jobs/job-form";

/** بيانات وظيفة لنموذج التعديل في لوحة التحكم (بدون تخزين مؤقت) */
export async function getJobForEdit(user: CurrentUser, id: string) {
  const job = await db.job.findFirst({
    where: { id, ...jobScope(user) },
    include: {
      questions: { orderBy: { order: "asc" } },
      criteria: { orderBy: { order: "asc" } },
      archive: { select: { jobId: true } },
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
  // ما حُذف من الطلبات يبقي الأسئلة مقفلة كما في saveJobAction
  return { values, hasApplications: job._count.applications > 0 || !!job.archive };
}

/** اختيار وظيفة بالكتابة: ما يكفي للتفريق بين وظيفتين بالمسمى نفسه */
export type JobChoice = { id: string; title: string; hint: string };

export async function jobChoices(user: CurrentUser, { q, invitable, exclude, limit, locale }: { q: string; invitable: boolean; exclude?: string; limit: number; locale: "ar" | "en" }): Promise<{ rows: JobChoice[]; more: boolean } | null> {
  if (!allows(user, JOB_VIEWERS)) return null;
  const [t, format, companies, rows] = await Promise.all([
    getTranslations({ locale, namespace: "Enums" }),
    getFormatter({ locale }),
    companyOptions(user, locale),
    db.job.findMany({
      where: { AND: [jobScope(user), q ? { id: { in: await searchJobs(q) } } : {}, invitable ? invitableJob() : {}, exclude ? { id: { not: exclude } } : {}] },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: limit + 1,
      select: { id: true, titleAr: true, titleEn: true, status: true, createdAt: true, company: { select: { nameAr: true, nameEn: true } } },
    }),
  ]);
  const ar = locale === "ar";
  const choices = rows.slice(0, limit).map((j) => ({
    id: j.id,
    title: ar ? j.titleAr : j.titleEn,
    hint: [companies.length > 1 ? (ar ? j.company.nameAr : j.company.nameEn) : null, t(`JobStatus.${j.status}`), format.dateTime(j.createdAt, { month: "long", year: "numeric" })].filter(Boolean).join(" · "),
  }));
  return { rows: choices, more: rows.length > limit };
}

/** محتوى الإعلان دون ما اعتُمد للوظيفة: يُملأ به إعلان قائم من وظيفة سابقة */
const CONTENT = ["descriptionAr", "descriptionEn", "requirementsAr", "requirementsEn", "minExperience", "interviewType", "interviewMinutes", "interviewLocation", "interviewUrl", "questions", "criteria"] as const satisfies (keyof JobFormValues)[];

/**
 * وظيفة سابقة لبدء إعلان جديد منها. المواعيد وعدد الشواغر لا تُنسخ، فهي لتلك المرة.
 * الأسئلة بلا معرّفاتها، فلا تبدو أسئلة الوظيفة الأولى.
 */
export async function getJobCopy(user: CurrentUser, from: unknown) {
  if (typeof from !== "string" || !from) return null;
  const source = await getJobForEdit(user, from);
  if (!source) return null;
  const { id, ...rest } = source.values;
  const values: JobFormValues = { ...rest, openings: "1", publishAt: "", closesAt: "", questions: rest.questions.map((q) => ({ ...q, id: undefined })) };
  const stages = await db.pipelineStage.findMany({ where: { jobId: id }, orderBy: { order: "asc" }, select: { nameEn: true, nameAr: true } });
  return {
    values,
    content: Object.fromEntries(CONTENT.map((key) => [key, values[key]])) as Pick<JobFormValues, (typeof CONTENT)[number]>,
    stages,
  };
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
