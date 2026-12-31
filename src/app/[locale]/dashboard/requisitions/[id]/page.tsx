import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { withdrawRequisitionAction } from "@/actions/requisitions";
import { ApprovalProgress, latestApproval } from "@/components/approval-progress";
import { buttonClass, secondaryButtonClass } from "@/components/ui";
import { Section, StatusBadge } from "@/components/ui-extra";
import { Link } from "@/i18n/navigation";
import { cityNames, jobCities } from "@/lib/cities";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { requisitionState } from "@/lib/job-terms";
import { requisitionScope } from "@/lib/requisitions";
import { JOB_VIEWERS, STAFF_ROLES, allows, can } from "@/lib/roles";

/** طلب احتياج: أين وصل اعتماده، ثم أين وصلت وظيفته. أعداد فقط دون أسماء المتقدمين */
export default async function RequisitionPage({ params }: PageProps<"/[locale]/dashboard/requisitions/[id]">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  const { id } = await params;
  await connection();
  const person = { select: { name: true, email: true } } as const;
  const [t, tJobs, tEnums, format, companies, job] = await Promise.all([
    getTranslations("Requisitions"),
    getTranslations("Jobs"),
    getTranslations("Enums"),
    getFormatter(),
    companyOptions(user, locale),
    db.job.findFirst({
      where: { AND: [requisitionScope(user), { id }] },
      include: { requisition: true, closing: { select: { jobId: true } }, company: true, department: true, createdBy: person, hiringManager: person, recruiter: person, approvals: latestApproval, _count: { select: { applications: true } } },
    }),
  ]);
  if (!job?.requisition) notFound();
  const { requisition } = job;
  const hired = await db.application.count({ where: { jobId: id, status: "HIRED" } });
  const ar = locale === "ar";
  const who = (u: { name: string | null; email: string } | null) => u && (u.name ?? u.email);
  const name = (r: { nameAr: string; nameEn: string }) => (ar ? r.nameAr : r.nameEn);
  const date = (d: Date | null) => d && format.dateTime(d, { dateStyle: "medium" });
  const approval = job.approvals[0];
  const state = requisitionState(job.status, approval?.status);
  const mine = job.createdById === user.id;
  const salary = [job.salaryMin, job.salaryMax].filter((n) => n != null).map((n) => format.number(n!)).join(" – ");
  const facts: [string, string | null | undefined][] = [
    [t("requestedBy"), who(job.createdBy)],
    [tJobs("company"), companies.length > 1 ? name(job.company) : null],
    [tJobs("department"), job.department && name(job.department)],
    [tJobs("hiringManager"), who(job.hiringManager)],
    [tJobs("openings"), job.openings?.toString()],
    [t("reason"), t(`reasons.${requisition.reason}`)],
    [t("neededBy"), format.dateTime(requisition.neededBy, { dateStyle: "medium", timeZone: "UTC" })],
    [t("salary"), salary && `${salary} ${job.salaryCurrency ?? "SAR"}`],
    [tJobs("employmentType"), tEnums(`EmploymentType.${job.employmentType}`)],
    [tJobs("workplaceType"), tEnums(`WorkplaceType.${job.workplaceType}`)],
    [tJobs("location"), cityNames(jobCities(job), locale)],
  ];
  const progress: [string, string | null | undefined][] = [
    [t("requestedAt"), date(requisition.createdAt)],
    [t("approvedAt"), date(requisition.approvedAt)],
    [tJobs("recruiter"), who(job.recruiter)],
    [t("publishedAt"), date(job.publishedAt)],
    [t("applications"), format.number(job._count.applications)],
    [t("hired"), t("hiredOf", { hired, openings: job.openings ?? "-" })],
  ];
  const list = (rows: typeof facts) => (
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd><bdi>{value}</bdi></dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold">{ar ? job.titleAr : job.titleEn}</h1>
          <StatusBadge status={state} label={t(`states.${state}`)} />
        </div>
        <div className="flex gap-3">
          {job.status !== "REQUESTED" && allows(user, JOB_VIEWERS) ? <Link href={`/dashboard/jobs/${job.id}`} className={buttonClass}>{t("openJob")}</Link> : null}
          {job.closing ? <Link href={`/dashboard/jobs/${job.id}/report`} className={secondaryButtonClass}>{tJobs("report")}</Link> : null}
          {mine && (state === "REJECTED" || state === "WITHDRAWN") ? <Link href={`/dashboard/requisitions/${job.id}/edit`} className={buttonClass}>{t("edit")}</Link> : null}
          {(mine && state === "PENDING_APPROVAL" && job.status === "REQUESTED") || (state === "REJECTED" && (mine || can(user, "jobs.approve"))) ? (
            <form action={withdrawRequisitionAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="jobId" value={job.id} />
              <button type="submit" className={secondaryButtonClass}>{t("withdraw")}</button>
            </form>
          ) : null}
        </div>
      </div>
      {job.status === "REQUESTED" ? (
        approval ? <Section title={t("approval")}><ApprovalProgress request={approval} /></Section> : null
      ) : (
        <Section title={t("progress")}>{list(progress)}</Section>
      )}
      <Section title={t("one")}>
        {list(facts)}
        <div className="text-sm">
          <p className="text-xs text-slate-500">{t("justification")}</p>
          <p className="whitespace-pre-line" dir="auto">{requisition.justification}</p>
        </div>
      </Section>
    </div>
  );
}
