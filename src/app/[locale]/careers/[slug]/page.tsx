import { Suspense } from "react";
import { ApplyLink } from "@/components/candidate/apply-link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { CompanyLogo } from "@/components/company-logo";
import { cityName, cityNames, findCity, jobCities } from "@/lib/cities";
import { logoUrl } from "@/lib/logo-type";
import { appUrl } from "@/lib/notify";
import { getOpenJob, listCompanies } from "@/lib/jobs";
import { Link } from "@/i18n/navigation";
import { buttonClass } from "@/components/ui";

const SCHEMA_EMPLOYMENT: Record<string, string> = {
  FULL_TIME: "FULL_TIME",
  PART_TIME: "PART_TIME",
  CONTRACT: "CONTRACTOR",
  INTERNSHIP: "INTERN",
};

export async function generateMetadata({ params }: PageProps<"/[locale]/careers/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const [job, locale] = await Promise.all([getOpenJob(slug), rootLocale()]);
  if (!job) return {};
  const ar = locale === "ar";
  const description = (ar ? job.descriptionAr : job.descriptionEn).replace(/\s+/g, " ").slice(0, 160);
  return {
    title: ar ? job.titleAr : job.titleEn,
    description,
    alternates: { languages: { ar: `/ar/careers/${slug}`, en: `/en/careers/${slug}` } },
    openGraph: { title: ar ? job.titleAr : job.titleEn, description, type: "website" },
  };
}

export default async function CareerDetailPage({ params }: PageProps<"/[locale]/careers/[slug]">) {
  const { slug } = await params;
  const locale = await rootLocale();
  const [job, companies, t, tEnums, format] = await Promise.all([
    getOpenJob(slug),
    listCompanies(),
    getTranslations("Careers"),
    getTranslations("Enums"),
    getFormatter(),
  ]);
  if (!job) notFound();

  const ar = locale === "ar";
  const title = ar ? job.titleAr : job.titleEn;
  const description = ar ? job.descriptionAr : job.descriptionEn;
  const requirements = ar ? job.requirementsAr : job.requirementsEn;
  const salaryShown = job.showSalary && job.salaryMin != null && job.salaryMax != null;

  const places = jobCities(job).map((city) => ({ "@type": "Place", address: { "@type": "PostalAddress", addressLocality: cityName(city, locale), addressCountry: findCity(city)?.country } }));
  // بيانات منظمة (JobPosting) لظهور الوظيفة في نتائج بحث الوظائف
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title,
    description: [description, requirements].filter(Boolean).join("\n\n"),
    datePosted: job.publishedAt?.toISOString(),
    validThrough: job.closesAt?.toISOString(),
    employmentType: SCHEMA_EMPLOYMENT[job.employmentType],
    hiringOrganization: { "@type": "Organization", name: ar ? job.company.nameAr : job.company.nameEn, ...(job.company.logo ? { logo: appUrl() + logoUrl(job.company.logo) } : {}) },
    jobLocation: places.length > 1 ? places : places[0],
    ...(job.workplaceType === "REMOTE" ? { jobLocationType: "TELECOMMUTE" } : {}),
    ...(salaryShown
      ? {
          baseSalary: {
            "@type": "MonetaryAmount",
            currency: job.salaryCurrency ?? "SAR",
            value: { "@type": "QuantitativeValue", minValue: job.salaryMin, maxValue: job.salaryMax, unitText: "MONTH" },
          },
        }
      : {}),
  };

  return (
    <article className="mx-auto max-w-3xl px-6 py-12">
      <script
        type="application/ld+json"
        // نهرّب "<" حتى لا يغلق نص الوظيفة وسم script
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <Link href="/careers" className="text-sm text-slate-500 hover:underline">{t("back")}</Link>
      {/* الشركة الوحيدة شعارها في أعلى الصفحة */}
      {job.company.logo && companies.length > 1 ? <div className="mt-6"><CompanyLogo logo={job.company.logo} name={ar ? job.company.nameAr : job.company.nameEn} className="h-14" /></div> : null}
      <h1 className="mt-4 text-3xl font-bold">{title}</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-400">
        {[
          companies.length > 1 ? (ar ? job.company.nameAr : job.company.nameEn) : null,
          job.department ? (ar ? job.department.nameAr : job.department.nameEn) : null,
          cityNames(jobCities(job), locale),
          tEnums(`EmploymentType.${job.employmentType}`),
          tEnums(`WorkplaceType.${job.workplaceType}`),
          job.minExperience != null ? t("experience", { years: job.minExperience }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {job.closesAt ? (
        <p className="mt-1 text-sm text-slate-500">{t("deadline", { date: format.dateTime(job.closesAt, { dateStyle: "medium" }) })}</p>
      ) : null}

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold">{t("description")}</h2>
        <p className="whitespace-pre-line leading-7 text-slate-700 dark:text-slate-300">{description}</p>
      </section>
      {requirements ? (
        <section className="mt-8 space-y-3">
          <h2 className="text-xl font-semibold">{t("requirements")}</h2>
          <p className="whitespace-pre-line leading-7 text-slate-700 dark:text-slate-300">{requirements}</p>
        </section>
      ) : null}
      {salaryShown ? (
        <section className="mt-8 space-y-2">
          <h2 className="text-xl font-semibold">{t("salary")}</h2>
          <p>
            {t("salaryRange", {
              min: format.number(job.salaryMin!),
              max: format.number(job.salaryMax!),
              currency: job.salaryCurrency ?? "SAR",
            })}
          </p>
        </section>
      ) : null}

      <div className="mt-10 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
        <Suspense fallback={<Link href={`/careers/${job.slug}/apply`} className={buttonClass}>{t("apply")}</Link>}>
          <ApplyLink slug={job.slug} label={t("apply")} className={buttonClass} />
        </Suspense>
      </div>
    </article>
  );
}
