import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "@/lib/db";
import type { EmploymentType, WorkplaceType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export const JOBS_TAG = "jobs";
export const DEPARTMENTS_TAG = "departments";

/** مراحل المسار الافتراضية لكل وظيفة جديدة */
export const DEFAULT_STAGES = [
  { nameAr: "جديد", nameEn: "New", kind: "SCREENING" },
  { nameAr: "فرز أولي", nameEn: "Screening", kind: "SCREENING" },
  { nameAr: "مقابلة هاتفية", nameEn: "Phone interview", kind: "INTERVIEW" },
  { nameAr: "مقابلة تقنية", nameEn: "Technical interview", kind: "INTERVIEW" },
  { nameAr: "مقابلة نهائية", nameEn: "Final interview", kind: "INTERVIEW" },
  { nameAr: "عرض وظيفي", nameEn: "Offer", kind: "OFFER" },
  { nameAr: "تعيين", nameEn: "Hired", kind: "HIRED" },
] as const;

export type CareersFilters = {
  q?: string;
  department?: string;
  workplace?: WorkplaceType;
  type?: EmploymentType;
};

/** شرط الوظيفة المنشورة التي لم ينتهِ موعد التقديم عليها */
function openJobsWhere(): Prisma.JobWhereInput {
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  return {
    status: "PUBLISHED",
    OR: [{ closesAt: null }, { closesAt: { gte: startOfToday } }],
  };
}

const publicJobSelect = {
  id: true,
  slug: true,
  titleAr: true,
  titleEn: true,
  location: true,
  employmentType: true,
  workplaceType: true,
  minExperience: true,
  publishedAt: true,
  closesAt: true,
  department: { select: { id: true, nameAr: true, nameEn: true } },
} satisfies Prisma.JobSelect;

// ───────── بيانات عامة (مخزنة مؤقتًا وتُحدَّث عند أي تغيير في الوظائف) ─────────

export async function listOpenJobs(filters: CareersFilters) {
  "use cache";
  cacheTag(JOBS_TAG);
  cacheLife("hours");

  const q = filters.q?.trim();
  return db.job.findMany({
    where: {
      AND: [
        openJobsWhere(),
        q
          ? {
              OR: [
                { titleAr: { contains: q, mode: "insensitive" } },
                { titleEn: { contains: q, mode: "insensitive" } },
              ],
            }
          : {},
        filters.department ? { departmentId: filters.department } : {},
        filters.workplace ? { workplaceType: filters.workplace } : {},
        filters.type ? { employmentType: filters.type } : {},
      ],
    },
    orderBy: { publishedAt: "desc" },
    select: publicJobSelect,
    take: 100,
  });
}

export async function getOpenJob(slug: string) {
  "use cache";
  cacheTag(JOBS_TAG);
  cacheLife("hours");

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
    orderBy: { nameEn: "asc" },
    select: { id: true, nameAr: true, nameEn: true },
  });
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
