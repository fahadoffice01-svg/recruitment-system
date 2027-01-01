import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { decideAutomationAction } from "@/actions/automation";
import { changeJobStatusAction, rejectRemainingAction, setRecruiterAction } from "@/actions/jobs";
import { cityNames, jobCities } from "@/lib/cities";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { jobScope } from "@/lib/scope";
import { JOB_VIEWERS, JOB_WORKERS, allows, can } from "@/lib/roles";
import { jobPolicy } from "@/lib/approvals";
import { ApprovalProgress, latestApproval } from "@/components/approval-progress";
import { isComplete, isPreapproved } from "@/lib/job-terms";
import { recruiterWhere } from "@/lib/requisitions";
import { isHiringDone, remainingWhere } from "@/lib/jobs";
import { CloseJobForm } from "@/components/jobs/close-job-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Link } from "@/i18n/navigation";
import { buttonClass, secondaryButtonClass } from "@/components/ui";
import { Section, Select, StatusBadge } from "@/components/ui-extra";

export default async function JobDetailPage({ params }: PageProps<"/[locale]/dashboard/jobs/[id]">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, JOB_VIEWERS);
  const { id } = await params;
  await connection();
  const [t, tReq, tEnums, tRules, format, companies, job] = await Promise.all([
    getTranslations("Jobs"),
    getTranslations("Requisitions"),
    getTranslations("Enums"),
    getTranslations("Automation"),
    getFormatter(),
    companyOptions(user, locale),
    db.job.findFirst({
      where: { id, ...jobScope(user) },
      include: {
        company: true,
        department: true,
        createdBy: { select: { name: true, email: true } },
        recruiter: { select: { name: true, email: true } },
        requisition: true,
        closing: true,
        hiringManager: { select: { name: true, email: true } },
        approvals: latestApproval,
        stages: { orderBy: { order: "asc" }, include: { requirements: { orderBy: { order: "asc" } } } },
        questions: { orderBy: { order: "asc" } },
        criteria: { orderBy: { order: "asc" } },
        automations: { where: { applicationId: null, status: { in: ["SUGGESTED", "SCHEDULED"] } }, orderBy: { runAt: "asc" } },
        _count: { select: { applications: { where: { status: "HIRED" } } } },
      },
    }),
  ]);
  if (!job) notFound();
  const hired = job._count.applications;
  const remaining = isHiringDone(job, hired) ? await db.application.count({ where: { jobId: id, ...remainingWhere } }) : 0;
  const waitsForDate = !!job.publishAt && job.publishAt > new Date();

  const ar = locale === "ar";
  const approver = can(user, "jobs.approve");
  const editor = can(user, "jobs.edit");
  const recruits = can(user, "candidates.manage");
  const seesCandidates = can(user, "candidates.view");
  const approval = job.approvals[0];
  const chainPending = job.status === "PENDING_APPROVAL" && approval?.status === "PENDING";
  const preapproved = !chainPending && isPreapproved(job, job.requisition);
  const complete = isComplete(job);
  const policy = preapproved ? null : job.status === "DRAFT" || (job.status === "PENDING_APPROVAL" && !chainPending) ? await jobPolicy(job) : null;
  const managerMissing = !job.hiringManagerId && !!policy?.steps.some((s) => s.type === "HIRING_MANAGER");
  const actions: { transition: string; label: string; primary?: boolean }[] = [];
  if (job.status === "DRAFT" && complete && preapproved && editor) actions.push({ transition: "submit", label: t(waitsForDate ? "publishScheduled" : "publish"), primary: true });
  else if (job.status === "DRAFT" && complete && !managerMissing) {
    if (approver && !policy) actions.push({ transition: "approve", label: t(waitsForDate ? "approveScheduled" : "approve"), primary: true });
    else if (editor) actions.push({ transition: "submit", label: t("submit"), primary: true });
  }
  if (job.status === "PENDING_APPROVAL" && approver) {
    if (!chainPending && !policy) actions.push({ transition: "approve", label: t(waitsForDate ? "approveScheduled" : "approve"), primary: true });
    if (!chainPending) actions.push({ transition: "reject", label: t("reject") });
  }
  if (job.status === "PENDING_APPROVAL" && editor && complete && policy && !managerMissing) actions.push({ transition: "submit", label: t("submit"), primary: true });
  if (chainPending && editor && approval.submitterIds.includes(user.id)) actions.push({ transition: "withdraw", label: t("withdraw") });
  if (job.status === "SCHEDULED" && approver) {
    actions.push({ transition: "publishNow", label: t("publishNow"), primary: true });
    actions.push({ transition: "unschedule", label: t("reject") });
  }
  if (job.status === "CLOSED" && approver) actions.push({ transition: "reopen", label: t(job.publishedAt ? "reopen" : "reopenDraft") });

  const closable = approver && job.status !== "CLOSED" && !job.company.archivedAt;
  // الشركة المؤرشفة لا تُنشر لها وظيفة حتى تعود
  if (job.company.archivedAt) actions.length = 0;

  // من يعتمد الوظائف يسندها لمن يشاء، ومن يعدّلها يستلم ما بلا مسؤول
  const recruiters = approver
    ? await db.user.findMany({ where: { OR: [recruiterWhere(job.companyId), ...(job.recruiterId ? [{ id: job.recruiterId }] : [])] }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true } })
    : [];

  const dateTime = (d: Date) => format.dateTime(d, { dateStyle: "medium", timeStyle: "short" });
  const date = (d: Date) => format.dateTime(d, { dateStyle: "medium" });

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold">{ar ? job.titleAr : job.titleEn}</h1>
            <StatusBadge status={job.status} label={tEnums(`JobStatus.${job.status}`)} />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {[
              companies.length > 1 ? (ar ? job.company.nameAr : job.company.nameEn) : null,
              job.department ? (ar ? job.department.nameAr : job.department.nameEn) : null,
              cityNames(jobCities(job), locale),
              tEnums(`EmploymentType.${job.employmentType}`),
              tEnums(`WorkplaceType.${job.workplaceType}`),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p className="text-xs text-slate-500">
            {[
              job.createdBy ? t("createdBy", { name: job.createdBy.name ?? job.createdBy.email }) : null,
              job.recruiter ? t("recruitedBy", { name: job.recruiter.name ?? job.recruiter.email }) : t("noRecruiter"),
              job.publishedAt ? t("publishedAt", { date: date(job.publishedAt) }) : null,
              job.hiringManager ? t("managedBy", { name: job.hiringManager.name ?? job.hiringManager.email }) : null,
              job.openings ? t("hiredOf", { hired, openings: job.openings }) : null,
              job.closesAt ? t("closesOn", { date: date(job.closesAt) }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex gap-2">
          {seesCandidates ? <Link href={`/dashboard/jobs/${job.id}/pipeline`} className={buttonClass}>{t("pipeline")}</Link> : null}
          {editor ? <Link href={`/dashboard/jobs/${job.id}/edit`} className={secondaryButtonClass}>{t("edit")}</Link> : null}
          {editor ? <Link href={`/dashboard/${job.company.requireRequisition ? "requisitions" : "jobs"}/new?from=${job.id}`} className={secondaryButtonClass}>{t("copy")}</Link> : null}
        </div>
      </div>

      <Section title={t("statusActions")}>
        {job.company.archivedAt ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("companyArchived")}</p> : null}
        {job.status === "DRAFT" && !complete ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("incomplete")}</p> : null}
        {job.status === "DRAFT" && job.requisition ? <p data-preapproved={preapproved} className="text-sm text-slate-600 dark:text-slate-400">{t(preapproved ? "preapproved" : "notPreapproved")}</p> : null}
        {policy ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t(managerMissing ? "chainNeedsManager" : "chainApplies", { policy: ar ? policy.nameAr : policy.nameEn })}
          </p>
        ) : null}
        {approval && (chainPending || approval.status === "REJECTED") ? <ApprovalProgress request={approval} /> : null}
        {job.status === "PENDING_APPROVAL" && !approver && !chainPending ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">{t("awaitingApproval")}</p>
        ) : null}
        {waitsForDate && job.publishAt && job.status !== "PUBLISHED" && job.status !== "CLOSED" ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">{t(job.status === "SCHEDULED" ? "scheduledFor" : "willPublishAt", { date: dateTime(job.publishAt) })}</p>
        ) : null}
        {job.closing ? (
          <div className="space-y-1 text-sm text-slate-600 dark:text-slate-400">
            <p>{t("closedBecause", { reason: t(`closeReasons.${job.closing.reason ?? "unknown"}`), date: date(job.closing.closedAt) })}</p>
            {job.closing.note ? <p className="whitespace-pre-line" dir="auto">{job.closing.note}</p> : null}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {job.closing ? <Link href={`/dashboard/jobs/${job.id}/report`} className={buttonClass}>{t("report")}</Link> : null}
          {actions.map((a) => (
            <form key={a.transition} action={changeJobStatusAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="jobId" value={job.id} />
              <input type="hidden" name="transition" value={a.transition} />
              <button type="submit" className={a.primary ? buttonClass : secondaryButtonClass}>{a.label}</button>
            </form>
          ))}
          {job.status === "PUBLISHED" ? (
            <Link href={`/careers/${job.slug}`} className={secondaryButtonClass}>{t("viewPublic")}</Link>
          ) : null}
          {recruits && job.status === "PUBLISHED" && job.company.talentPoolMonths > 0 ? (
            <Link href={`/dashboard/talent-pool?job=${job.id}&fit=1`} className={secondaryButtonClass}>{t("talentPool")}</Link>
          ) : null}
        </div>
        {closable ? <CloseJobForm jobId={job.id} published={job.status === "PUBLISHED"} /> : null}
      </Section>

      {approver || (editor && !job.recruiterId) ? (
        <Section title={t("recruiterTitle")}>
          <form action={setRecruiterAction} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="jobId" value={job.id} />
            {approver ? (
              <>
                <div className="min-w-60">
                  <Select key={job.recruiterId} label={t("recruiter")} name="recruiterId" defaultValue={job.recruiterId ?? ""} required>
                    <option value="">{t("noRecruiter")}</option>
                    {recruiters.map((u) => <option key={u.id} value={u.id}>{u.name ?? u.email}</option>)}
                  </Select>
                </div>
                <button type="submit" className={secondaryButtonClass}>{t("assignRecruiter")}</button>
              </>
            ) : (
              <button type="submit" name="recruiterId" value={user.id} className={secondaryButtonClass}>{t("takeJob")}</button>
            )}
          </form>
        </Section>
      ) : null}

      {job.requisition && (allows(user, JOB_WORKERS) || job.createdById === user.id || job.hiringManagerId === user.id) ? (
        <Section title={tReq("one")}>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-slate-500">{tReq("reason")}</dt><dd>{tReq(`reasons.${job.requisition.reason}`)}</dd></div>
            <div><dt className="text-xs text-slate-500">{tReq("neededBy")}</dt><dd>{format.dateTime(job.requisition.neededBy, { dateStyle: "medium", timeZone: "UTC" })}</dd></div>
          </dl>
          <p className="whitespace-pre-line text-sm" dir="auto">{job.requisition.justification}</p>
        </Section>
      ) : null}

      {job.automations.map((run) => (
        <Section key={run.id} title={t("automationTitle")}>
          <p data-automation={run.ruleKey} className="text-sm">
            {t(run.status === "SUGGESTED" ? "automationSuggested" : "automationScheduled", { rule: tRules(`rules.${run.ruleKey}.title`), date: dateTime(run.runAt) })}
          </p>
          {approver ? (
            <form action={decideAutomationAction} className="flex flex-wrap gap-3">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="runId" value={run.id} />
              <button type="submit" name="decision" value="execute" className={buttonClass}>{t("automationExecute")}</button>
              <button type="submit" name="decision" value="dismiss" className={secondaryButtonClass}>{t("automationDismiss")}</button>
            </form>
          ) : null}
        </Section>
      ))}

      {recruits && remaining > 0 ? (
        <Section title={t("wrapUpTitle")}>
          <p className="text-sm">{t(job.closing?.reason === "CANCELLED" ? "wrapUpCancelled" : "wrapUp", { count: remaining })}</p>
          <form action={rejectRemainingAction}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="jobId" value={job.id} />
            <ConfirmButton message={t("wrapUpConfirm", { count: remaining })}>{t("wrapUpAction")}</ConfirmButton>
          </form>
        </Section>
      ) : null}

      <Section title={t("sectionDescription")}>
        <p className="whitespace-pre-line text-slate-700 dark:text-slate-300">{ar ? job.descriptionAr : job.descriptionEn}</p>
        {(ar ? job.requirementsAr : job.requirementsEn) ? (
          <p className="whitespace-pre-line text-slate-700 dark:text-slate-300">{ar ? job.requirementsAr : job.requirementsEn}</p>
        ) : null}
      </Section>

      <div className="grid gap-6 sm:grid-cols-2">
        <Section title={t("stages")}>
          <ol className="list-decimal space-y-1 ps-5 text-sm">
            {job.stages.map((s) => (
              <li key={s.id}>
                {ar ? s.nameAr : s.nameEn}
                {s.requirements.length ? <span className="block text-xs text-slate-500">{s.requirements.map((r) => (ar ? r.nameAr : r.nameEn)).join(" · ")}</span> : null}
              </li>
            ))}
          </ol>
        </Section>
        <Section title={t("questions")}>
          {job.questions.length === 0 ? (
            <p className="text-sm text-slate-500">{t("noQuestions")}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {job.questions.map((q) => (
                <li key={q.id}>
                  <span>{ar ? q.textAr : q.textEn}</span>
                  <span className="ms-2 text-xs text-slate-500">{tEnums(`QuestionType.${q.type}`)}</span>
                  {q.isKnockout ? (
                    <span className="ms-2 rounded bg-red-50 px-1.5 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{t("knockoutBadge")}</span>
                  ) : null}
                  {q.requiredAnswer ? (
                    <span className="ms-2 text-xs text-slate-500">{t("requiredBadge", { answer: q.requiredAnswer })}</span>
                  ) : null}
                  {q.weight ? <span className="ms-2 text-xs text-slate-500">{t("weightBadge", { weight: q.weight })}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title={t("sectionCriteria")}>
          {job.criteria.length === 0 ? (
            <p className="text-sm text-slate-500">{t("noCriteria")}</p>
          ) : (
            <ul className="list-disc space-y-1 ps-5 text-sm">
              {job.criteria.map((c) => (
                <li key={c.id}>
                  {ar ? c.nameAr : c.nameEn}
                  {c.weight > 1 ? <span className="ms-2 text-xs text-slate-500">{t("weightBadge", { weight: c.weight })}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
