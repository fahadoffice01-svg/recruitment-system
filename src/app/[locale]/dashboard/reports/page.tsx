import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { PERIODS, getReport, type Period } from "@/lib/reports";
import { JOB_APPROVERS } from "@/lib/roles";
import { Link } from "@/i18n/navigation";
import { Section } from "@/components/ui-extra";

/** لوحة التقارير لمدير التوظيف ومدير النظام */
export default async function ReportsPage({ searchParams }: PageProps<"/[locale]/dashboard/reports">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, JOB_APPROVERS);
  await connection();
  const { period: raw, company: rawCompany } = await searchParams;
  const period: Period = typeof raw === "string" && raw in PERIODS ? (raw as Period) : "90";
  const companies = await companyOptions(user, locale);
  const company = companies.find((c) => c.id === rawCompany)?.id;
  const [t, format, report] = await Promise.all([getTranslations("Reports"), getFormatter(), getReport({ companyId: company ?? user.companyId }, period)]);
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
        {companies.length > 1 ? (
          <nav className="flex w-full flex-wrap gap-2" aria-label={t("company")}>
            {[{ id: undefined, name: t("allCompanies") }, ...companies].map((c) => (
              <Link
                key={c.id ?? "all"}
                href={href(period, c.id)}
                aria-current={c.id === company ? "page" : undefined}
                className={`rounded-full px-3 py-1 text-sm ${c.id === company ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"}`}
              >
                {c.name}
              </Link>
            ))}
          </nav>
        ) : null}
      </div>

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
        <div className="lg:col-span-2">
          <Section title={t("byJob")}>
            {report.jobs.length === 0 ? (
              <p className="text-sm text-slate-500">{t("empty")}</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="py-2 text-start font-medium">{t("job")}</th>
                    <th className="py-2 text-start font-medium">{t("applications")}</th>
                    <th className="py-2 text-start font-medium">{t("active")}</th>
                    <th className="py-2 text-start font-medium">{t("hired")}</th>
                    <th className="py-2 text-start font-medium">{t("rejected")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.jobs.map((j) => (
                    <tr key={j.id} className="border-t border-slate-200 dark:border-slate-800">
                      <td className="py-2">
                        <Link href={`/dashboard/jobs/${j.id}/pipeline`} className="hover:underline">{ar ? j.titleAr : j.titleEn}</Link>
                      </td>
                      <td className="py-2 font-medium">{format.number(j.total)}</td>
                      <td className="py-2">{format.number(j.active)}</td>
                      <td className="py-2">{format.number(j.hired)}</td>
                      <td className="py-2">{format.number(j.rejected)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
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
