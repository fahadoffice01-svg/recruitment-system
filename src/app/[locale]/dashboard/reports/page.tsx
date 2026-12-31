import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { CompanyTabs } from "@/components/company-tabs";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { PERIODS, getReport, periodOf, type Period } from "@/lib/reports";
import { JOB_VIEWERS, allows, can } from "@/lib/roles";
import { Link } from "@/i18n/navigation";
import { Section } from "@/components/ui-extra";
import { secondaryButtonClass } from "@/components/ui";

/** أكثر ما يُعرض من الوظائف قبل طلب عرضها كلها */
const TOP_JOBS = 50;

/** لوحة التقارير لمدير التوظيف ومدير النظام */
export default async function ReportsPage({ searchParams }: PageProps<"/[locale]/dashboard/reports">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["reports.view"]);
  await connection();
  const { period: raw, company: rawCompany, export: exported, jobs: rawJobs } = await searchParams;
  const period = periodOf(raw);
  const companies = await companyOptions(user, locale);
  const company = companies.find((c) => c.id === rawCompany)?.id;
  const [t, tJobs, format, report] = await Promise.all([getTranslations("Reports"), getTranslations("Jobs"), getFormatter(), getReport({ companyId: company ?? user.companyId }, period)]);
  const top = rawJobs === "all" ? report.jobs : report.jobs.slice(0, TOP_JOBS);
  const href = (p: Period, c?: string) => `/dashboard/reports?${new URLSearchParams({ period: p, ...(c ? { company: c } : {}) })}`;
  const ar = locale === "ar";
  const pct = (n: number, of: number) => (of ? format.number(n / of, { style: "percent", maximumFractionDigits: 0 }) : "-");

  const stats = [
    { label: t("applications"), value: format.number(report.totals.applications) },
    { label: t("active"), value: format.number(report.totals.active) },
    { label: t("hired"), value: format.number(report.totals.hired) },
    { label: t("openJobs"), value: format.number(report.totals.openJobs) },
    { label: t("avgDaysToHire"), value: report.totals.avgDaysToHire === null ? "-" : t("days", { n: report.totals.avgDaysToHire }) },
  ];
  // تقرير الوظيفة لمن يعمل عليها، ودور يرى الإحصاءات وحدها يكتفي بالجدول
  const linked = (id: string, name: string) => (allows(user, JOB_VIEWERS) ? <Link href={`/dashboard/jobs/${id}/report`} className="hover:underline">{name}</Link> : name);
  const f = report.funnel;
  const funnel = [
    { key: "applied", value: f.applied },
    { key: "screened", value: f.screened },
    { key: "interviewed", value: f.interviewed },
    { key: "offered", value: f.offered },
    { key: "hired", value: f.hired },
  ] as const;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <nav className="flex gap-2" aria-label={t("period")}>
          {(Object.keys(PERIODS) as Period[]).map((p) => (
            <Link
              key={p}
              href={href(p, company)}
              aria-current={p === period ? "page" : undefined}
              className={`rounded-full px-3 py-1 text-sm ${p === period ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"}`}
            >
              {t(`periods.${p}`)}
            </Link>
          ))}
        </nav>
        {/* تنزيل لا تنقّل، فلا يُستخدم Link */}
        <a href={`/api/exports/reports?${new URLSearchParams({ period, locale, ...(company ? { company } : {}) })}`} className={secondaryButtonClass}>{t("export")}</a>
        {companies.length > 1 ? <CompanyTabs label={t("company")} all={t("allCompanies")} companies={companies} current={company} href={(c) => href(period, c)} /> : null}
      </div>

      {exported === "limit" ? <p role="alert" className="text-sm text-red-600">{t("exportLimit")}</p> : null}

      <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <dt className="text-sm text-slate-600 dark:text-slate-400">{s.label}</dt>
            <dd className="mt-1 text-2xl font-bold">{s.value}</dd>
          </div>
        ))}
      </dl>

      <Section title={t("funnel")}>
        <table className="w-full text-sm">
          <thead className="text-slate-600 dark:text-slate-400">
            <tr>
              <th className="py-2 text-start font-medium">{t("stage")}</th>
              <th className="py-2 text-start font-medium">{t("count")}</th>
              <th className="py-2 text-start font-medium">{t("ofApplied")}</th>
              <th className="py-2 text-start font-medium">{t("fromPrevious")}</th>
            </tr>
          </thead>
          <tbody>
            {funnel.map((row, i) => (
              <tr key={row.key} className="border-t border-slate-200 dark:border-slate-800">
                <td className="py-2">{t(`funnelSteps.${row.key}`)}</td>
                <td className="py-2 font-medium">{format.number(row.value)}</td>
                <td className="py-2">{pct(row.value, f.applied)}</td>
                <td className="py-2">{i === 0 ? "-" : pct(row.value, funnel[i - 1].value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {report.closings.length ? (
            <Section title={t("closings")}>
              <table className="w-full text-sm">
                <thead className="text-slate-600 dark:text-slate-400">
                  <tr>{[t("job"), t("closeReason"), t("hired"), t("closedAt")].map((h) => <th key={h} className="py-2 text-start font-medium">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {report.closings.map((c) => (
                    <tr key={c.jobId} className="border-t border-slate-200 dark:border-slate-800">
                      <td className="py-2">{linked(c.jobId, ar ? c.job.titleAr : c.job.titleEn)}</td>
                      <td className="py-2">{tJobs(`closeReasons.${c.reason ?? "unknown"}`)}</td>
                      <td className="py-2">{format.number(c.hired)}{c.job.openings ? ` / ${format.number(c.job.openings)}` : ""}</td>
                      <td className="py-2">{format.dateTime(c.closedAt, { dateStyle: "medium" })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          ) : null}
          <Section title={t("byJob")}>
            <CountsTable
              label={t("job")}
              rows={top.map((j) => ({ ...j, name: can(user, "candidates.view") ? <Link href={`/dashboard/jobs/${j.id}/pipeline`} className="hover:underline">{ar ? j.titleAr : j.titleEn}</Link> : ar ? j.titleAr : j.titleEn }))}
            />
            {report.jobs.length > top.length ? (
              <p className="text-xs text-slate-500">
                {t("topJobs", { n: TOP_JOBS, total: report.jobs.length })} <Link href={`${href(period, company)}&jobs=all`} className="underline">{t("allJobs")}</Link>
              </p>
            ) : null}
          </Section>
          {report.sectors.length ? (
            <Section title={t("bySector")}>
              <CountsTable label={t("sector")} rows={report.sectors.map((s) => ({ ...s, name: s.id ? <bdi>{s.id}</bdi> : t("noSector") }))} />
            </Section>
          ) : null}
          <Section title={t("byDepartment")}>
            <CountsTable
              label={t("department")}
              rows={report.departments.map((d) => ({
                ...d,
                name: <>{d.id ? (ar ? d.nameAr : d.nameEn) : t("noDepartment")}{d.company && companies.length > 1 && !company ? <span className="ms-2 text-xs text-slate-500">{ar ? d.company.nameAr : d.company.nameEn}</span> : null}{d.sector ? <span className="ms-2 text-xs text-slate-500"><bdi>{d.sector}</bdi></span> : null}</>,
              }))}
            />
          </Section>
        </div>
        <Section title={t("sources")}>
          {report.sources.length === 0 ? (
            <p className="text-sm text-slate-500">{t("empty")}</p>
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {report.sources.map((s) => (
                  <tr key={s.source} className="border-t border-slate-200 first:border-0 dark:border-slate-800">
                    <td className="py-2 text-start"><bdi>{s.source === "careers" ? t("directSource") : s.source}</bdi></td>
                    <td className="px-3 py-2 text-end font-medium">{format.number(s.count)}</td>
                    <td className="w-12 py-2 text-end text-slate-500">{pct(s.count, f.applied)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-xs text-slate-500">{t("sourceHint")}</p>
        </Section>
      </div>
    </div>
  );
}

type Row = { id: string; name: React.ReactNode; total: number; active: number; hired: number; rejected: number };

async function CountsTable({ label, rows }: { label: string; rows: Row[] }) {
  const [t, format] = await Promise.all([getTranslations("Reports"), getFormatter()]);
  if (!rows.length) return <p className="text-sm text-slate-500">{t("empty")}</p>;
  return (
    <table className="w-full text-sm">
      <thead className="text-slate-600 dark:text-slate-400">
        <tr>
          {[label, t("applications"), t("active"), t("hired"), t("rejected")].map((h) => <th key={h} className="py-2 text-start font-medium">{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="border-t border-slate-200 dark:border-slate-800">
            <td className="py-2">{r.name}</td>
            <td className="py-2 font-medium">{format.number(r.total)}</td>
            <td className="py-2">{format.number(r.active)}</td>
            <td className="py-2">{format.number(r.hired)}</td>
            <td className="py-2">{format.number(r.rejected)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
