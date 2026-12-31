import { CompanyLogo } from "@/components/company-logo";
import { Suspense } from "react";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { canonicalCity, cityName, cityNames, jobCities } from "@/lib/cities";
import { listCompanies, listDepartments, listOpenCities, listOpenJobs, type CareersFilters } from "@/lib/jobs";
import { Link } from "@/i18n/navigation";
import { Pagination, pageOf } from "@/components/pagination";
import { buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import type { EmploymentType, WorkplaceType } from "@/generated/prisma/enums";

const WORKPLACES: WorkplaceType[] = ["ONSITE", "HYBRID", "REMOTE"];
const TYPES: EmploymentType[] = ["FULL_TIME", "PART_TIME", "CONTRACT", "INTERNSHIP"];

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Careers");
  return { title: t("title"), description: t("subtitle") };
}

export default async function CareersPage({ searchParams }: PageProps<"/[locale]/careers">) {
  const t = await getTranslations("Careers");
  return (
    <div className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-400">{t("subtitle")}</p>
      <Suspense fallback={<p className="mt-8 text-slate-500">...</p>}>
        <JobsList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function JobsList({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const [companies, allDepartments, openCities] = await Promise.all([listCompanies(), listDepartments(), listOpenCities()]);
  const wanted = canonicalCity(one(params.city)?.slice(0, 100) ?? "");
  const company = companies.find((c) => c.id === one(params.company))?.id;
  const departments = allDepartments.filter((d) => !company || d.companyId === company);
  const filters: CareersFilters = {
    q: one(params.q)?.slice(0, 100) || undefined,
    company,
    // قسم بقي من تصفية شركة أخرى لا يفرغ النتائج
    department: departments.find((d) => d.id === one(params.department))?.id,
    // مدينة أُغلقت وظائفها بعد حفظ الرابط: النتيجة فارغة لا كل الوظائف
    city: wanted || undefined,
    workplace: WORKPLACES.find((w) => w === one(params.workplace)),
    type: TYPES.find((v) => v === one(params.type)),
  };

  const locale = await rootLocale();
  const page = pageOf(one(params.page));
  const [t, tEnums, format, { total, pages, jobs }] = await Promise.all([
    getTranslations("Careers"),
    getTranslations("Enums"),
    getFormatter(),
    listOpenJobs(filters, page),
  ]);
  const pageHref = (n: number) => `/careers?${new URLSearchParams([...Object.entries(filters).flatMap(([key, value]) => (value ? [[key, value]] : [])), ["page", String(n)]])}`;
  const ar = locale === "ar";
  const several = companies.length > 1;
  const cities = [...new Set([...openCities, ...(wanted ? [wanted] : [])])].map((value) => ({ value, name: cityName(value, locale) })).sort((a, b) => a.name.localeCompare(b.name, locale));

  return (
    <>
      <form method="get" className="mt-8 grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-6 dark:border-slate-800">
        <input name="q" defaultValue={filters.q} placeholder={t("search")} aria-label={t("search")} className={`${inputClass} ${cities.length > 1 ? "sm:col-span-2" : "sm:col-span-3"}`} />
        {several ? (
          <select name="company" defaultValue={company ?? ""} aria-label={t("allCompanies")} className={`${inputClass} ${cities.length > 1 ? "sm:col-span-4" : "sm:col-span-3"}`}>
            <option value="">{t("allCompanies")}</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{ar ? c.nameAr : c.nameEn}</option>
            ))}
          </select>
        ) : null}
        {cities.length > 1 ? (
          <select name="city" defaultValue={wanted} aria-label={t("allCities")} className={inputClass}>
            <option value="">{t("allCities")}</option>
            {cities.map((c) => (
              <option key={c.value} value={c.value}>{c.name}</option>
            ))}
          </select>
        ) : null}
        <select name="department" defaultValue={filters.department ?? ""} aria-label={t("allDepartments")} className={inputClass}>
          <option value="">{t("allDepartments")}</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>{[several && !company ? companies.find((c) => c.id === d.companyId) : null, d].map((x) => x && (ar ? x.nameAr : x.nameEn)).filter(Boolean).join(" · ")}</option>
          ))}
        </select>
        <select name="workplace" defaultValue={filters.workplace ?? ""} aria-label={t("allWorkplaces")} className={inputClass}>
          <option value="">{t("allWorkplaces")}</option>
          {WORKPLACES.map((w) => (
            <option key={w} value={w}>{tEnums(`WorkplaceType.${w}`)}</option>
          ))}
        </select>
        <select name="type" defaultValue={filters.type ?? ""} aria-label={t("allTypes")} className={inputClass}>
          <option value="">{t("allTypes")}</option>
          {TYPES.map((v) => (
            <option key={v} value={v}>{tEnums(`EmploymentType.${v}`)}</option>
          ))}
        </select>
        <div className="flex gap-2 sm:col-span-full">
          <button type="submit" className={buttonClass}>{t("filter")}</button>
          <Link href="/careers" className={secondaryButtonClass}>{t("reset")}</Link>
        </div>
      </form>

      <p className="mt-6 text-sm text-slate-500">{t("count", { count: total })}</p>

      {jobs.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700">{t("empty")}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {jobs.map((job) => (
            <li key={job.id}>
              <Link href={`/careers/${job.slug}`} className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 p-5 hover:border-slate-400 dark:border-slate-800 dark:hover:border-slate-600">
                <div className="min-w-60 flex-1">
                <h2 className="text-lg font-semibold">{ar ? job.titleAr : job.titleEn}</h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  {[
                    several ? (ar ? job.company.nameAr : job.company.nameEn) : null,
                    job.department ? (ar ? job.department.nameAr : job.department.nameEn) : null,
                    cityNames(jobCities(job), locale),
                    tEnums(`EmploymentType.${job.employmentType}`),
                    tEnums(`WorkplaceType.${job.workplaceType}`),
                    job.minExperience != null ? t("experience", { years: job.minExperience }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  {[
                    job.publishedAt ? t("posted", { date: format.dateTime(job.publishedAt, { dateStyle: "medium" }) }) : null,
                    job.closesAt ? t("deadline", { date: format.dateTime(job.closesAt, { dateStyle: "medium" }) }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                </div>
                {several && job.company.logo ? <CompanyLogo logo={job.company.logo} name={ar ? job.company.nameAr : job.company.nameEn} /> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6"><Pagination page={page} pages={pages} href={pageHref} /></div>
    </>
  );
}
