import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { jobCities } from "@/lib/cities";
import { db } from "@/lib/db";
import { searchJobs } from "@/lib/search";
import type { EmploymentType, WorkplaceType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export const JOBS_TAG = "jobs";
export const DEPARTMENTS_TAG = "departments";

// الأتمتة تنشر وتغلق من خارج الطلبات فلا تستطيع تحديث الوسم، لذلك لا يتأخر التغيير أكثر من 5 دقائق
const JOBS_CACHE = { stale: 60, revalidate: 60, expire: 300 };

export type CareersFilters = {
  q?: string;
  company?: string;
  department?: string;
  /** كما هي محفوظة في الوظيفة */
  city?: string;
  workplace?: WorkplaceType;
  type?: EmploymentType;
};

/** شرط الوظيفة المنشورة التي لم ينتهِ موعد التقديم عليها */
export function openJobsWhere(): Prisma.JobWhereInput {
  return {
    status: "PUBLISHED",
    OR: [{ closesAt: null }, { closesAt: { gte: new Date() } }],
  };
}

const publicJobSelect = {
  id: true,
  slug: true,
  companyId: true,
  titleAr: true,
  titleEn: true,
  location: true,
  otherLocations: true,
  employmentType: true,
  workplaceType: true,
  minExperience: true,
  publishedAt: true,
  closesAt: true,
  company: { select: { nameAr: true, nameEn: true, logo: true } },
  department: { select: { id: true, nameAr: true, nameEn: true } },
} satisfies Prisma.JobSelect;

// ───────── بيانات عامة (مخزنة مؤقتًا وتُحدَّث عند أي تغيير في الوظائف) ─────────

const PER_PAGE = 30;

export async function listOpenJobs(filters: CareersFilters, page: number) {
  "use cache";
  cacheTag(JOBS_TAG);
  cacheLife(JOBS_CACHE);

  const q = filters.q?.trim();
  const where: Prisma.JobWhereInput = {
    AND: [
      openJobsWhere(),
      q ? { id: { in: await searchJobs(q) } } : {},
      filters.company ? { companyId: filters.company } : {},
      filters.department ? { departmentId: filters.department } : {},
      filters.city ? { OR: [{ location: filters.city }, { otherLocations: { has: filters.city } }] } : {},
      filters.workplace ? { workplaceType: filters.workplace } : {},
      filters.type ? { employmentType: filters.type } : {},
    ],
  };
  const [total, jobs] = await Promise.all([
    db.job.count({ where }),
    db.job.findMany({ where, orderBy: [{ publishedAt: "desc" }, { id: "asc" }], select: publicJobSelect, skip: (page - 1) * PER_PAGE, take: PER_PAGE }),
  ]);
  return { total, pages: Math.max(Math.ceil(total / PER_PAGE), 1), jobs };
}

/** مدن الوظائف المفتوحة وحدها، فلا يختار المتقدم مدينة بلا وظائف */
export async function listOpenCities(): Promise<string[]> {
  "use cache";
  cacheTag(JOBS_TAG);
  cacheLife(JOBS_CACHE);

  const rows = await db.job.findMany({ where: openJobsWhere(), select: { location: true, otherLocations: true } });
  return [...new Set(rows.flatMap(jobCities))];
}

export async function getOpenJob(slug: string) {
  "use cache";
  cacheTag(JOBS_TAG);
  cacheLife(JOBS_CACHE);

  return db.job.findFirst({
    where: { AND: [openJobsWhere(), { slug }] },
    select: {
      ...publicJobSelect,
      descriptionAr: true,
      descriptionEn: true,
      requirementsAr: true,
      requirementsEn: true,
      salaryMin: true,
      salaryMax: true,
      salaryCurrency: true,
      showSalary: true,
      questions: {
        orderBy: { order: "asc" },
        // الإجابة المطلوبة لا تُرسل للمتصفح؛ التقييم يتم في الخادم فقط
        select: { id: true, textAr: true, textEn: true, type: true, options: true },
      },
    },
  });
}

export async function listDepartments() {
  "use cache";
  cacheTag(DEPARTMENTS_TAG);
  cacheLife("days");

  return db.department.findMany({
    where: { company: { archivedAt: null } },
    orderBy: { nameEn: "asc" },
    select: { id: true, nameAr: true, nameEn: true, companyId: true },
  });
}

/** الشركات العاملة. اسم الشركة وتصفيتها يظهران للمتقدم إن تعددت */
export async function listCompanies() {
  "use cache";
  cacheTag(DEPARTMENTS_TAG);
  cacheLife("days");

  return db.company.findMany({
    where: { archivedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, nameAr: true, nameEn: true, logo: true },
  });
}

/** المرشحون الذين ينتظرون ردًا عند إنهاء الوظيفة، عدا من يُجهَّز له عرض أو أُرسل إليه */
export const remainingWhere = {
  status: "ACTIVE",
  OR: [{ offer: null }, { offer: { status: "DECLINED" } }],
} satisfies Prisma.ApplicationWhereInput;

/** وظيفة لم يُلغَ احتياجها. ما أُلغي لا تدعو الأتمتة مرشحيه ولا تتابعهم. وسبب الإغلاق فارغ في الوظائف القديمة */
export const jobAlive = {
  AND: [{ OR: [{ closing: null }, { closing: { reason: null } }, { closing: { reason: { not: "CANCELLED" } } }] }],
} satisfies Prisma.JobWhereInput;

/** انتهى التعيين: أُغلقت الوظيفة وأُلغي احتياجها، أو بلغ المعيّنون عدد الشواغر، أو عُيّن مرشح واحد على الأقل إن لم يُحدد العدد */
export function isHiringDone(job: { status: string; openings: number | null; closing: { reason: string | null } | null }, hired: number) {
  return job.status === "CLOSED" && (job.closing?.reason === "CANCELLED" || hired >= (job.openings ?? 1));
}

// ───────── أدوات ─────────

export function makeSlug(titleEn: string): string {
  const base = titleEn
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base || "job"}-${suffix}`;
}

/** اختيار النص حسب اللغة */
export function pick<T extends Record<string, unknown>, K extends string>(
  row: T,
  field: K,
  locale: string,
): string {
  const key = `${field}${locale === "ar" ? "Ar" : "En"}` as keyof T;
  return (row[key] as string | null) ?? "";
}
