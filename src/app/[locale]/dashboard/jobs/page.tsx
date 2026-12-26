import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { jobScope } from "@/lib/scope";
import { JOB_VIEWERS, can } from "@/lib/roles";
import { Link } from "@/i18n/navigation";
import { buttonClass } from "@/components/ui";
import { StatusBadge } from "@/components/ui-extra";
import type { JobStatus } from "@/generated/prisma/enums";

const STATUSES: JobStatus[] = ["DRAFT", "PENDING_APPROVAL", "SCHEDULED", "PUBLISHED", "CLOSED"];

export default async function JobsPage({ searchParams }: PageProps<"/[locale]/dashboard/jobs">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, JOB_VIEWERS);
  const { status } = await searchParams;
  const active = STATUSES.find((s) => s === status);

  const [t, tEnums, format, companies, jobs] = await Promise.all([
    getTranslations("Jobs"),
    getTranslations("Enums"),
    getFormatter(),
    companyOptions(user, locale),
    db.job.findMany({
      where: { ...jobScope(user), ...(active ? { status: active } : {}) },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        titleAr: true,
        titleEn: true,
        status: true,
        updatedAt: true,
        company: { select: { nameAr: true, nameEn: true } },
        department: { select: { nameAr: true, nameEn: true } },
        _count: { select: { applications: true } },
      },
    }),
  ]);

  const tab = (href: string, label: string, on: boolean) => (
    <Link
      key={href}
      href={href}
      className={`rounded-full px-3 py-1 text-sm ${on ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        {can(user, "jobs.edit") ? <Link href="/dashboard/jobs/new" className={buttonClass}>{t("newJob")}</Link> : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {tab("/dashboard/jobs", t("all"), !active)}
        {STATUSES.map((s) => tab(`/dashboard/jobs?status=${s}`, tEnums(`JobStatus.${s}`), active === s))}
      </div>

      {jobs.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 text-start font-medium">{t("colTitle")}</th>
                {companies.length > 1 ? <th className="px-4 py-3 text-start font-medium">{t("company")}</th> : null}
                <th className="px-4 py-3 text-start font-medium">{t("colDepartment")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colStatus")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colApplications")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colUpdated")}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id} className="border-t border-slate-200 dark:border-slate-800">
                  <td className="px-4 py-3">
                    <Link href={`/dashboard/jobs/${job.id}`} className="font-medium hover:underline">
                      {locale === "ar" ? job.titleAr : job.titleEn}
                    </Link>
                  </td>
                  {companies.length > 1 ? <td className="px-4 py-3">{locale === "ar" ? job.company.nameAr : job.company.nameEn}</td> : null}
                  <td className="px-4 py-3">
                    {job.department ? (locale === "ar" ? job.department.nameAr : job.department.nameEn) : "-"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={job.status} label={tEnums(`JobStatus.${job.status}`)} />
                  </td>
                  <td className="px-4 py-3">
                    {can(user, "candidates.manage") ? <Link href={`/dashboard/jobs/${job.id}/pipeline`} className="underline">{job._count.applications}</Link> : job._count.applications}
                  </td>
                  <td className="px-4 py-3">{format.dateTime(job.updatedAt, { dateStyle: "medium" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
