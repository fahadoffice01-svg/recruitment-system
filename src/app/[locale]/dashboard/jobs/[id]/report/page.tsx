import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { Section, StatusBadge } from "@/components/ui-extra";
import { secondaryButtonClass } from "@/components/ui";
import { Link } from "@/i18n/navigation";
import { cityNames, jobCities } from "@/lib/cities";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { getJobReport } from "@/lib/job-report";
import { JOB_VIEWERS, STAFF_ROLES, allows } from "@/lib/roles";

/** تقرير إغلاق الوظيفة: أعداد ومدد دون أسماء المتقدمين، ومتوسط الراتب لمن يعمل على العروض فقط */
export default async function JobReportPage({ params }: PageProps<"/[locale]/dashboard/jobs/[id]/report">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  const { id } = await params;
  await connection();
  const [t, tJobs, tEnums, tReports, tReasons, format, companies, report] = await Promise.all([
    getTranslations("JobReport"),
    getTranslations("Jobs"),
    getTranslations("Enums"),
    getTranslations("Reports"),
    getTranslations("Pipeline"),
    getFormatter(),
    companyOptions(user, locale),
    getJobReport(user, id),
  ]);
  if (!report) notFound();
  const { job, closing, tally } = report;
  const ar = locale === "ar";
  const name = (r: { nameAr: string; nameEn: string }) => (ar ? r.nameAr : r.nameEn);
  const who = (u: { name: string | null; email: string } | null) => u && (u.name ?? u.email);
  const number = (n: number) => format.number(n);
  const days = (n: number | null) => (n === null ? "-" : tReports("days", { n }));
  const money = (n: number, currency: string) => `${number(n)} ${currency}`;
  const range = [job.salaryMin, job.salaryMax].filter((n) => n !== null).map(number).join(" – ");

  const stats: [string, string][] = [
    [t("hired"), job.openings ? t("hiredOf", { hired: number(tally.hired), openings: number(job.openings) }) : number(tally.hired)],
    [t("applications"), number(tally.applications)],
    [t("interviewed"), number(tally.interviewed)],
    [t("offered"), number(tally.offered)],
    [t("declined"), number(tally.declined)],
    [t("toHire"), days(report.daysToHire)],
  ];
  const facts: [string, string | null][] = [
    [t("reason"), tJobs(`closeReasons.${closing.reason ?? "unknown"}`)],
    [t("closedBy"), who(closing.closedBy) ?? (closing.reason ? t("automatic") : null)],
    [tJobs("recruiter"), who(job.recruiter)],
    [tJobs("hiringManager"), who(job.hiringManager)],
    ...report.pay.map((p): [string, string] => [t("averageSalary"), money(p.average, p.currency)]),
    [t("salaryRange"), report.pay.length && range ? `${range} ${job.salaryCurrency ?? "SAR"}` : null],
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <p className="text-sm text-slate-500">{t("title")}</p>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold">{ar ? job.titleAr : job.titleEn}</h1>
            <StatusBadge status={job.status} label={tEnums(`JobStatus.${job.status}`)} />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {[companies.length > 1 ? name(job.company) : null, job.department && name(job.department), cityNames(jobCities(job), locale)].filter(Boolean).join(" · ")}
          </p>
        </div>
        {allows(user, JOB_VIEWERS) ? <Link href={`/dashboard/jobs/${job.id}`} className={secondaryButtonClass}>{t("openJob")}</Link> : null}
      </div>

      {tally.active ? (
        <p data-unfinished className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{t("unfinished", { count: tally.active })}</p>
      ) : null}

      <dl className="grid gap-4 sm:grid-cols-3">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <dt className="text-sm text-slate-600 dark:text-slate-400">{label}</dt>
            <dd className="mt-1 text-2xl font-bold">{value}</dd>
          </div>
        ))}
      </dl>

      <Section title={t("closing")}>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          {facts.filter(([, value]) => value).map(([label, value]) => (
            <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd><bdi>{value}</bdi></dd></div>
          ))}
        </dl>
        {closing.note ? <p className="whitespace-pre-line text-sm" dir="auto">{closing.note}</p> : null}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title={t("timeline")}>
          <Table
            head={[t("event"), t("date"), t("sinceStart")]}
            rows={report.timeline.map((e) => ({ key: e.key, cells: [t(`events.${e.key}`), format.dateTime(e.date, { dateStyle: "medium" }), days(e.days)] }))}
          />
        </Section>
        <Section title={t("stages")}>
          <Table
            head={[tReports("stage"), t("passed"), t("averageStay")]}
            rows={report.stages.map((s) => ({
              key: s.id,
              cells: [name(s), number(s.count), <>{days(s.days)}{s.id === report.slowest ? <span data-slowest className="ms-2 rounded bg-amber-100 px-1.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">{t("slowest")}</span> : null}</>],
            }))}
          />
          <p className="text-xs text-slate-500">{t("stagesHint")}</p>
        </Section>
        <Section title={tReports("sources")}>
          {report.sources.length ? (
            <Table
              head={[t("source"), t("applications"), t("hired")]}
              rows={report.sources.map((s) => ({ key: s.source, cells: [<bdi key="source">{s.source === "careers" ? tReports("directSource") : s.source}</bdi>, number(s.applications), number(s.hired)] }))}
            />
          ) : <p className="text-sm text-slate-500">{t("noApplications")}</p>}
        </Section>
        <Section title={t("reasons")}>
          {report.reasons.length ? (
            <Table
              head={[t("reason"), tReports("count")]}
              rows={report.reasons.map((r) => ({ key: r.reason, cells: [tReasons(`reasons.${r.reason}`), number(r.count)] }))}
            />
          ) : <p className="text-sm text-slate-500">{t("noRejections")}</p>}
          {tally.withdrawn ? <p className="text-sm">{t("withdrawn", { count: tally.withdrawn })}</p> : null}
        </Section>
      </div>
      <p className="text-xs text-slate-500">{t("privacy")}</p>
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: { key: string; cells: React.ReactNode[] }[] }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-slate-600 dark:text-slate-400">
        <tr>{head.map((h) => <th key={h} className="py-2 text-start font-medium">{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} data-row={r.key} className="border-t border-slate-200 dark:border-slate-800">
            {r.cells.map((c, i) => <td key={i} className="py-2">{c}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
