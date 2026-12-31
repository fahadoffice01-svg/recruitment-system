import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { cityName, cityNames, jobCities } from "@/lib/cities";
import { decidableSteps } from "@/lib/approvals";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { staffOptions } from "@/lib/job-admin";
import { utcToZonedLocal } from "@/lib/pipeline";
import { STAFF_ROLES } from "@/lib/roles";
import { ApprovalProgress, latestApproval } from "@/components/approval-progress";
import { DecideForm, DelegateForm } from "@/components/approval-forms";
import { Section } from "@/components/ui-extra";

const person = { select: { name: true, email: true } } as const;

/** ما ينتظر قرار المستخدم، بكل ما يحتاجه ليقرر، حتى لو لم تكن له صلاحية صفحات التوظيف */
export default async function ApprovalsPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  await connection();
  const [mine, all] = await Promise.all([decidableSteps(user, "mine"), decidableSteps(user)]);
  const [t, tReq, tEnums, format, own, steps, me] = await Promise.all([
    getTranslations("Approvals"),
    getTranslations("Requisitions"),
    getTranslations("Enums"),
    getFormatter(),
    db.approvalStep.findMany({ where: mine, select: { id: true } }),
    db.approvalStep.findMany({
      where: all,
      orderBy: { activatedAt: "asc" },
      take: 100,
      select: {
        id: true,
        request: {
          include: {
            steps: latestApproval.include.steps,
            requestedBy: person,
            job: { include: { department: true, hiringManager: person, requisition: true } },
            application: { select: { offer: true, job: { include: { department: true, hiringManager: person } }, profile: { select: { user: person } } } },
          },
        },
      },
    }),
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { delegateId: true, delegateUntil: true } }),
  ]);
  const staff = (await staffOptions({ companyId: user.companyId })).filter((u) => u.id !== user.id);
  const ar = locale === "ar";
  const who = (u: { name: string | null; email: string }) => u.name ?? u.email;
  const ownIds = new Set(own.map((s) => s.id));
  const groups = [
    { title: t("mine"), empty: t("empty"), rows: steps.filter((s) => ownIds.has(s.id)) },
    { title: t("others"), empty: "", rows: steps.filter((s) => !ownIds.has(s.id)) },
  ];
  const delegating = me.delegateUntil && me.delegateUntil > new Date();

  const facts = (request: (typeof steps)[number]["request"]): [string, string][] => {
    const job = (request.job ?? request.application?.job)!;
    const offer = request.application?.offer;
    const salaryRange = [job.salaryMin, job.salaryMax].filter((n) => n != null).map((n) => format.number(n!)).join(" – ");
    const salary = offer ? `${format.number(offer.salary)} ${offer.currency}` : salaryRange;
    const requisition = request.job?.status === "REQUESTED" ? request.job.requisition : null;
    const rows: [string, string | null | undefined][] = [
      [t("requestedBy"), who(request.requestedBy)],
      [t("department"), job.department && (ar ? job.department.nameAr : job.department.nameEn)],
      [t("types.HIRING_MANAGER"), job.hiringManager && who(job.hiringManager)],
      [t("salary"), salary ? (offer ? salary : `${salary} SAR`) : t("unspecified")],
      [t("salaryRange"), offer && salaryRange ? `${salaryRange} ${job.salaryCurrency ?? "SAR"}` : null],
      [t("rangeReason"), offer?.rangeReason],
      [t("startDate"), offer?.startDate && format.dateTime(offer.startDate, { dateStyle: "medium", timeZone: "UTC" })],
      [t("openings"), offer ? null : job.openings ? format.number(job.openings) : t("unspecified")],
      [t("employmentType"), offer ? null : tEnums(`EmploymentType.${job.employmentType}`)],
      [t("location"), offer ? offer.location && cityName(offer.location, locale) : cityNames(jobCities(job), locale)],
      [tReq("reason"), requisition && tReq(`reasons.${requisition.reason}`)],
      [tReq("neededBy"), requisition && format.dateTime(requisition.neededBy, { dateStyle: "medium", timeZone: "UTC" })],
    ];
    return rows.filter((r): r is [string, string] => !!r[1]);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      {groups.map((g) =>
        g.rows.length === 0 && !g.empty ? null : (
          <div key={g.title} className="space-y-4">
            <h2 className="text-xl font-semibold">{g.title}</h2>
            {g.rows.length === 0 ? <p className="text-sm text-slate-500">{g.empty}</p> : null}
            {g.rows.map(({ id, request }) => {
              const job = (request.job ?? request.application?.job)!;
              const candidate = request.application?.profile.user;
              const requisition = request.job?.status === "REQUESTED" ? request.job.requisition : null;
              const jobTitle = ar ? job.titleAr : job.titleEn;
              return (
                <article key={id} data-approval-card={requisition ? "REQUISITION" : request.kind} className="space-y-4 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
                  <h3 className="text-lg font-semibold" dir="auto">
                    {candidate ? t("offerFor", { candidate: who(candidate), job: jobTitle }) : t(requisition ? "requisition" : "jobRequest", { job: jobTitle })}
                  </h3>
                  <dl className="grid gap-3 text-sm sm:grid-cols-3">
                    {facts(request).map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-xs text-slate-500">{label}</dt>
                        <dd><bdi>{value}</bdi></dd>
                      </div>
                    ))}
                  </dl>
                  {requisition ? (
                    <div className="text-sm">
                      <p className="text-xs text-slate-500">{tReq("justification")}</p>
                      <p className="whitespace-pre-line" dir="auto">{requisition.justification}</p>
                    </div>
                  ) : request.job ? (
                    <details className="text-sm">
                      <summary className="cursor-pointer">{t("description")}</summary>
                      <p className="mt-2 whitespace-pre-line">{ar ? job.descriptionAr : job.descriptionEn}</p>
                    </details>
                  ) : null}
                  <ApprovalProgress request={request} />
                  <p className="text-xs text-slate-500">{t(requisition ? "finalRequisition" : request.kind === "JOB" ? "finalJob" : "finalOffer")}</p>
                  <DecideForm locale={locale} stepId={id} />
                </article>
              );
            })}
          </div>
        ),
      )}
      <Section title={t("delegation")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("delegationHint")}</p>
        <DelegateForm locale={locale} staff={staff} delegateId={(delegating && me.delegateId) || ""} until={delegating ? utcToZonedLocal(me.delegateUntil!).slice(0, 10) : ""} />
      </Section>
    </div>
  );
}
