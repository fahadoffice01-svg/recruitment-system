import { notFound, redirect as nextRedirect } from "next/navigation";
import { InviteForm, ReadyInviteForm } from "@/components/pipeline/invite-form";
import { cityName, jobCities } from "@/lib/cities";
import { availableSlots } from "@/lib/interviews";
import { findDuplicates } from "@/lib/duplicates";
import { answerShare } from "@/lib/screening";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { cancelInviteAction,
  addTagAction,
  deleteNoteAction,
  interviewStatusAction,
  rateAction,
  removeTagAction,
  reopenApplicationAction,
} from "@/actions/pipeline";
import { closeMessagesAction, sendMessageAction } from "@/actions/messages";
import { MessageForm } from "@/components/message-form";
import { MessageList } from "@/components/message-list";
import { messageTemplates, messageVars } from "@/lib/messages";
import { fillMessage, openToMessages } from "@/lib/message-rules";
import { db } from "@/lib/db";
import { missingMandatory } from "@/lib/requirement-rules";
import { RequirementActions } from "@/components/pipeline/requirements";
import { requireRole } from "@/lib/dal";
import { applicationScope, staffOf } from "@/lib/scope";
import { findPolicy, offerFacts } from "@/lib/approvals";
import { isOfferExpired } from "@/lib/offers";
import { ApprovalProgress, latestApproval } from "@/components/approval-progress";
import { APP_TIMEZONE, REJECTION_REASONS, applicationAccess, utcToZonedLocal } from "@/lib/pipeline";
import { OFFER_VIEWERS, STAFF_ROLES, allows, can } from "@/lib/roles";
import { isFeedbackLocked, overallScore, summarizeScores, visibleFeedbacks, weightedAverage } from "@/lib/scorecard";
import { Link } from "@/i18n/navigation";
import { inputClass, secondaryButtonClass } from "@/components/ui";
import { Section, StatusBadge } from "@/components/ui-extra";
import { Suggestions } from "@/components/pipeline/suggestions";
import { DecideReviewForm, RequestReviewForm } from "@/components/pipeline/review-forms";
import { AddendumForm, ExtendOfferForm, FeedbackForm, InterviewForm, NoteForm, OfferForm, RejectForm, SendOfferForm } from "@/components/pipeline/forms";

const APP_STATUS_STYLE: Record<string, string> = {
  ACTIVE: "PENDING_APPROVAL",
  REJECTED: "CLOSED",
  WITHDRAWN: "DRAFT",
  HIRED: "PUBLISHED",
};

const OPEN_INTERVIEW = ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"];

export default async function ApplicationPage({ params }: PageProps<"/[locale]/dashboard/applications/[id]">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  const { id } = await params;
  const access = await applicationAccess(user, id);
  if (!access) nextRedirect(`/${locale}/dashboard`);
  // full يعمل على الطلب، وsees يرى ملفه كله ومعه من يطّلع فقط
  const full = access === "full";
  const sees = access !== "interviewer";
  // راتب العرض لمن يجهّزه أو يعتمده
  const seesOffer = full && allows(user, OFFER_VIEWERS);

  const [t, tMessages, tEnums, tRoles, format, app] = await Promise.all([
    getTranslations("Pipeline"),
    getTranslations("Messages"),
    getTranslations("Enums"),
    getTranslations("Roles"),
    getFormatter(),
    db.application.findUnique({
      where: { id },
      include: {
        job: { select: { id: true, companyId: true, company: { select: { nameAr: true, nameEn: true } }, location: true, otherLocations: true, titleAr: true, titleEn: true, departmentId: true, openings: true, interviewType: true, interviewMinutes: true, interviewLocation: true, interviewUrl: true, salaryMin: true, salaryMax: true, salaryCurrency: true, hiringManager: { select: { id: true, name: true, email: true, isActive: true } }, criteria: { orderBy: { order: "asc" } }, stages: { where: { requirements: { some: {} } }, orderBy: { order: "asc" }, select: { id: true, nameAr: true, nameEn: true, order: true, requirements: { orderBy: { order: "asc" } } } } } },
        stage: { select: { nameAr: true, nameEn: true, order: true } },
        requirements: { include: { decidedBy: { select: { name: true, email: true } } } },
        resume: { select: { id: true, fileName: true } },
        profile: { include: { user: { select: { name: true, email: true, locale: true } } } },
        answers: { include: { question: { select: { textAr: true, textEn: true, isKnockout: true, order: true, type: true, options: true, requiredAnswer: true, weight: true } } } },
        interviews: {
          orderBy: { scheduledAt: "asc" },
          include: {
            interviewers: { include: { user: { select: { id: true, name: true, email: true } } } },
            feedbacks: {
              orderBy: { createdAt: "asc" },
              include: { interviewer: { select: { id: true, name: true, email: true } }, scores: { orderBy: { order: "asc" } } },
            },
          },
        },
        notes: { orderBy: { createdAt: "desc" }, include: { author: { select: { id: true, name: true, email: true } } } },
        messages: { orderBy: { createdAt: "asc" }, include: { author: { select: { name: true, email: true } } } },
        tags: { include: { tag: true } },
        offer: true,
        approvals: latestApproval,
        automations: { where: { ruleKey: "invite_accepted", status: { in: ["SUGGESTED", "SCHEDULED"] } }, take: 1 },
        invites: { orderBy: { createdAt: "desc" }, take: 1, include: { interviewers: { include: { user: { select: { name: true, email: true } } } } } },
        managerReviews: { orderBy: { createdAt: "desc" }, include: { decidedBy: { select: { name: true, email: true } } } },
      },
    }),
  ]);
  if (!app) notFound();

  const people = sees ? ((await findDuplicates(user, [app.profileId])).get(app.profileId) ?? []) : [];
  const [staff, activity, related] = sees
    ? await Promise.all([
        full ? db.user.findMany({
          where: { isActive: true, role: { in: [...STAFF_ROLES] }, ...staffOf(app.job.companyId) },
          orderBy: { name: "asc" },
          select: { id: true, name: true, email: true, role: true, customRole: { select: { nameAr: true, nameEn: true } } },
        }) : [],
        db.activityLog.findMany({
          where: {
            OR: [
              { entityType: "Application", entityId: app.id },
              { entityType: "Interview", entityId: { in: app.interviews.map((i) => i.id) } },
            ],
          },
          orderBy: { createdAt: "desc" },
          take: 30,
          include: { actor: { select: { name: true, email: true } } },
        }),
        db.application.findMany({
          where: { ...applicationScope(user), id: { not: app.id }, profileId: { in: [app.profileId, ...people.map((d) => d.profileId)] } },
          orderBy: { submittedAt: "desc" },
          take: 20,
          select: { id: true, status: true, submittedAt: true, profileId: true, job: { select: { titleAr: true, titleEn: true } } },
        }),
      ])
    : [[], [], []];
  const totalWeight = app.answers.reduce((sum, a) => sum + a.question.weight, 0);

  const ar = locale === "ar";
  // القالب يُدرج بلغة المرشح، لا بلغة من يكتب
  const templates = full && openToMessages(app.status) ? await messageTemplates(app.job.companyId) : [];
  const vars = messageVars(app);
  const insertable = templates.map((x) => ({ id: x.id, name: ar ? x.nameAr : x.nameEn, body: fillMessage(app.profile.user.locale === "ar" ? x.bodyAr : x.bodyEn, vars) }));
  const who = (u: { name: string | null; email: string }) => u.name ?? u.email;
  const dt = (d: Date) => format.dateTime(d, { dateStyle: "medium", timeStyle: "short" });
  const p = app.profile;
  const answers = [...app.answers].sort((a, b) => a.question.order - b.question.order);
  // المقيّم يرى مقابلاته فقط
  const interviews = sees ? app.interviews : app.interviews.filter((i) => i.interviewers.some((x) => x.userId === user.id));
  const seen = interviews.flatMap((i) => visibleFeedbacks(i, user.id));
  const summary = summarizeScores(seen);
  const overall = overallScore(seen);
  const readyInvite = app.managerReviews[0]?.status === "ACCEPTED" ? app.automations[0] : undefined;
  const invite = app.invites.find((i) => i.status === "OPEN" || i.status === "EXPIRED");
  const freeSlots =
    full && invite?.status === "OPEN"
      ? (await availableSlots({ companyId: app.job.companyId, interviewerIds: invite.interviewers.map((i) => i.userId), profileId: app.profileId, durationMinutes: invite.durationMinutes, until: invite.until })).length
      : 0;
  const places = jobCities(app.job);
  const isActive = app.status === "ACTIVE";
  // المتطلبات كلها قبل العرض
  const offerBlocked = missingMandatory(app.job.stages.flatMap((s) => s.requirements), app.requirements).length;
  const review = app.managerReviews[0];
  const isHiringManager = app.job.hiringManager?.id === user.id;
  const approval = app.approvals[0];
  const chainPending = approval?.status === "PENDING";
  const draftOffer = seesOffer && app.offer?.status === "DRAFT" ? app.offer : null;
  const offerExpired = !!app.offer && isOfferExpired(app.offer);
  const chained = !!draftOffer && (chainPending || !!(await findPolicy("OFFER", offerFacts(app.job, draftOffer))));
  const hidden = (name: string, value: string) => (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name={name} value={value} />
    </>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold" dir="auto">{sees ? who(p.user) : (p.user.name ?? "—")}</h1>
            <StatusBadge status={APP_STATUS_STYLE[app.status]} label={tEnums(`ApplicationStatus.${app.status}`)} />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {ar ? app.job.titleAr : app.job.titleEn}
            {app.stage ? ` · ${t("stageLabel", { stage: ar ? app.stage.nameAr : app.stage.nameEn })}` : ""}
            {` · ${t("submitted", { date: dt(app.submittedAt) })}`}
          </p>
          {sees && app.status === "REJECTED" && app.rejectionReason ? (
            <p className="text-sm text-red-700 dark:text-red-400">
              {t("rejectedFor", { reason: app.rejectionReason === "knockout" ? t("reasons.knockout") : t(`reasons.${app.rejectionReason}`) })}
            </p>
          ) : null}
        </div>
        {sees ? (
          <Link href={`/dashboard/jobs/${app.job.id}/pipeline`} className={secondaryButtonClass}>{t("backToPipeline")}</Link>
        ) : (
          <Link href="/dashboard/interviews" className={secondaryButtonClass}>{t("myInterviews")}</Link>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {full && isActive ? <Suggestions locale={locale} applicationId={app.id} /> : null}
          {(full && isActive) || ((sees || isHiringManager) && app.managerReviews.length) ? (
            <Section title={t("reviewSection")}>
              <ul className="space-y-2 text-sm">
                {app.managerReviews.map((r) => (
                  <li key={r.id} data-review-status={r.status}>
                    {t(`reviewStatus.${r.status}`)} · {dt(r.decidedAt ?? r.createdAt)}
                    {r.decidedBy ? ` · ${who(r.decidedBy)}` : ""}
                    {r.comment ? <span className="block whitespace-pre-line text-slate-600 dark:text-slate-400" dir="auto">{r.comment}</span> : null}
                  </li>
                ))}
              </ul>
              {isActive && review?.status === "PENDING" && isHiringManager ? <DecideReviewForm locale={locale} reviewId={review.id} /> : null}
              {full && isActive && (review?.status !== "PENDING" || !app.job.hiringManager?.isActive) ? (
                app.job.hiringManager?.isActive ? (
                  <RequestReviewForm locale={locale} applicationId={app.id} again={!!review} />
                ) : (
                  <p className="text-sm text-slate-500">{t("reviewNoManager")}</p>
                )
              ) : null}
            </Section>
          ) : null}
          <Section title={t("profile")}>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {sees ? <Item label={t("email")} value={p.user.email} ltr /> : null}
              {sees ? <Item label={t("phone")} value={p.phone} ltr /> : null}
              <Item label={t("city")} value={cityName(p.city, locale)} />
              {app.cities.length ? <Item label={t("acceptedCities")} value={app.cities.map((c) => (places.includes(c) ? cityName(c, locale) : t("cityGone", { city: cityName(c, locale) }))).join(t("listSeparator"))} /> : null}
              <Item label={t("years")} value={p.yearsOfExperience?.toString()} />
              <Item label="LinkedIn" value={p.linkedinUrl} link />
              <Item label="GitHub" value={p.githubUrl} link />
              <Item label={t("portfolio")} value={p.portfolioUrl} link />
            </dl>
            {app.resume ? (
              <a href={`/api/resumes/${app.resume.id}`} className={secondaryButtonClass}>
                {t("downloadResume", { name: app.resume.fileName })}
              </a>
            ) : (
              <p className="text-sm text-slate-500">{t("noResume")}</p>
            )}
            {app.coverLetter ? (
              <div className="space-y-1">
                <h3 className="text-sm font-medium">{t("coverLetter")}</h3>
                <p className="whitespace-pre-line text-sm text-slate-700 dark:text-slate-300" dir="auto">{app.coverLetter}</p>
              </div>
            ) : null}
          </Section>

          {related.length ? (
            <Section title={t("relatedApplications")}>
              {people.length ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("duplicateHint")}</p> : null}
              <ul className="space-y-2 text-sm">
                {related.map((r) => {
                  const reasons = people.find((d) => d.profileId === r.profileId)?.reasons;
                  return (
                    <li key={r.id} data-related={r.id} className="flex flex-wrap items-baseline justify-between gap-2">
                      <Link href={`/dashboard/applications/${r.id}`} className="font-medium hover:underline">{ar ? r.job.titleAr : r.job.titleEn}</Link>
                      <span className="text-xs text-slate-500">
                        {[reasons ? reasons.map((x) => t(`duplicateReason.${x}`)).join(t("listSeparator")) : t("sameAccount"), tEnums(`ApplicationStatus.${r.status}`), format.dateTime(r.submittedAt, { dateStyle: "medium" })].join(" · ")}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          {answers.length ? (
            <Section title={t("answers")}>
              {sees && app.score != null ? (
                <p data-score className="text-sm">
                  <span className="font-semibold">{t("matchScore", { score: app.score })}</span>
                  <span className="block text-xs text-slate-500">{t("matchScoreHint")}</span>
                </p>
              ) : null}
              <ul className="space-y-2 text-sm">
                {answers.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>{ar ? a.question.textAr : a.question.textEn}</span>
                    <span className="flex items-center gap-2">
                      <span className="font-medium" dir="auto">{a.value === "yes" ? t("yes") : a.value === "no" ? t("no") : a.value}</span>
                      {sees && a.question.weight ? (
                        <span className="text-xs text-slate-500">
                          {t("scorePart", {
                            points: format.number((100 * a.question.weight * answerShare(a.question, a.value)) / totalWeight, { maximumFractionDigits: 1 }),
                            of: format.number((100 * a.question.weight) / totalWeight, { maximumFractionDigits: 1 }),
                          })}
                        </span>
                      ) : null}
                      {a.passed === false ? (
                        <span className="rounded bg-red-50 px-1.5 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">
                          {a.question.isKnockout ? t("knockoutFailed") : t("notMatching")}
                        </span>
                      ) : a.passed ? (
                        <span className="rounded bg-green-50 px-1.5 text-xs text-green-700 dark:bg-green-950 dark:text-green-300">{t("matching")}</span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {summary.length ? (
            <Section title={t("scoreSummary")}>
              <p className="text-sm text-slate-600 dark:text-slate-400">{t("scoreSummaryHint", { count: seen.filter((f) => f.scores.length).length })}</p>
              <table data-score-summary className="w-full text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th scope="col" className="py-1 text-start font-medium">{t("criterion")}</th>
                    <th scope="col" className="py-1 text-start font-medium">{t("average")}</th>
                    <th scope="col" className="py-1 text-start font-medium">{t("scoreRange")}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((c) => (
                    <tr key={`${c.nameAr}|${c.nameEn}`} className="border-t border-slate-200 dark:border-slate-800">
                      <th scope="row" className="py-2 text-start font-normal">
                        {ar ? c.nameAr : c.nameEn}
                        {c.weight > 1 ? <span className="ms-2 text-xs text-slate-500">{t("criterionWeight", { weight: c.weight })}</span> : null}
                      </th>
                      <td className="py-2 font-medium">
                        {c.average === null ? t("notAssessed") : t("averageOf", { value: format.number(c.average, { maximumFractionDigits: 1 }), count: c.count })}
                      </td>
                      <td className="py-2">
                        {c.min === null || c.max === null ? "—" : <bdi dir="ltr">{c.min === c.max ? c.min : `${c.min} – ${c.max}`}</bdi>}
                        {c.min !== null && c.max !== null && c.max - c.min >= 2 ? (
                          <span className="ms-2 rounded bg-amber-100 px-1.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">{t("scoresDiffer")}</span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
                {overall === null ? null : (
                  <tfoot>
                    <tr data-overall className="border-t-2 border-slate-300 dark:border-slate-700">
                      <th scope="row" className="py-2 text-start font-semibold">{t("overallScore")}</th>
                      <td colSpan={2} className="py-2 font-semibold">{t("outOfFive", { value: format.number(overall, { maximumFractionDigits: 1 }) })}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </Section>
          ) : null}

          {sees && app.job.stages.length ? (
            <Section title={t("requirements")}>
              <p className="text-sm text-slate-600 dark:text-slate-400">{offerBlocked ? t("requirementsMissingCount", { count: offerBlocked }) : t("requirementsDone")}</p>
              {app.job.stages.map((s) => (
                <div key={s.id} className="space-y-2">
                  <h3 className="text-sm font-semibold">
                    {ar ? s.nameAr : s.nameEn}
                    {s.order > (app.stage?.order ?? 0) ? <span className="ms-2 text-xs font-normal text-slate-500">{t("requirementLater")}</span> : null}
                  </h3>
                  <ul className="space-y-2">
                    {s.requirements.map((r) => {
                      const item = app.requirements.find((i) => i.requirementId === r.id);
                      const status = item?.status ?? "MISSING";
                      const settled = status === "ACCEPTED" || status === "WAIVED";
                      const decisions = settled
                        ? (["reopen"] as const)
                        : ([
                            ...(r.type === "CHECK" || status === "SUBMITTED" ? (["accept"] as const) : []),
                            ...(status === "SUBMITTED" ? (["reject"] as const) : []),
                            ...(can(user, "offers.approve") ? (["waive"] as const) : []),
                          ] as const);
                      return (
                        <li key={r.id} data-requirement={status} className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="font-medium">
                              {ar ? r.nameAr : r.nameEn}
                              <span className="ms-2 text-xs font-normal text-slate-500">{t(r.mandatory ? "mandatory" : "optional")}{r.type === "CHECK" ? ` · ${t("internalCheck")}` : ""}</span>
                            </span>
                            <span className={status === "ACCEPTED" ? "text-green-700 dark:text-green-400" : status === "SUBMITTED" ? "text-amber-800 dark:text-amber-300" : "text-slate-600 dark:text-slate-400"}>
                              {t(r.type === "CHECK" && status !== "WAIVED" ? `checkStatus.${status === "ACCEPTED" ? "ACCEPTED" : "MISSING"}` : `requirementStatus.${status}`)}
                              {item?.decidedBy ? ` · ${who(item.decidedBy)}` : ""}
                            </span>
                          </div>
                          {item?.storageKey ? (
                            <a href={`/api/documents/${item.id}`} className="break-all underline" dir="auto">{item.fileName}</a>
                          ) : r.type === "DOCUMENT" && item && item.status !== "WAIVED" ? (
                            <p className="text-xs text-slate-500">{t("documentPurged")}</p>
                          ) : null}
                          {item?.comment ? <p dir="auto">{t("requirementComment", { text: item.comment })}</p> : null}
                          {full && isActive && decisions.length ? (
                            <RequirementActions locale={locale} applicationId={app.id} requirementId={r.id} version={item?.updatedAt.toISOString() ?? ""} isCheck={r.type === "CHECK"} decisions={[...decisions]} />
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </Section>
          ) : null}

          <Section title={t("interviews")}>
            {interviews.length === 0 ? <p className="text-sm text-slate-500">{t("noInterviews")}</p> : null}
            <ul className="space-y-4">
              {interviews.map((iv) => {
                const mine = iv.feedbacks.find((f) => f.interviewerId === user.id);
                const assigned = iv.interviewers.some((x) => x.userId === user.id);
                const open = OPEN_INTERVIEW.includes(iv.status);
                const others = visibleFeedbacks(iv, user.id).filter((f) => f !== mine);
                const hiddenCount = iv.feedbacks.filter((f) => f !== mine).length - others.length;
                const locked = !!mine && isFeedbackLocked(iv, user.id);
                const canRate = assigned && !locked && iv.status !== "CANCELLED" && iv.status !== "NO_SHOW";
                // تقييمي يظهر في القائمة عندما لا يعرضه النموذج
                const shown = mine && !canRate ? [mine, ...others] : others;
                // تعديل تقييم سابق يبقى على معاييره وقت كتابته
                const criteria = mine?.scores.length ? mine.scores : app.job.criteria.map((c) => ({ ...c, score: undefined }));
                return (
                  <li key={iv.id} data-interview={iv.id} className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium">
                        {tEnums(`InterviewType.${iv.type}`)} · {dt(iv.scheduledAt)} · {t("minutes", { count: iv.durationMinutes })}
                      </p>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs dark:bg-slate-800">{tEnums(`InterviewStatus.${iv.status}`)}</span>
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {iv.location ? <span dir="auto">{iv.location}</span> : null}
                      {iv.location && iv.meetingUrl ? " · " : null}
                      {iv.meetingUrl ? <a href={iv.meetingUrl} className="underline" dir="ltr" rel="noreferrer noopener" target="_blank">{t("meetingLink")}</a> : null}
                    </p>
                    <p className="text-sm">{t("interviewersList", { names: iv.interviewers.map((x) => who(x.user)).join("، ") })}</p>
                    {iv.status === "RESCHEDULE_REQUESTED" && iv.candidateNote ? (
                      <p className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300" dir="auto">
                        {t("rescheduleNote", { note: iv.candidateNote })}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      <a href={`/api/interviews/${iv.id}/ics`} className={secondaryButtonClass}>{t("addToCalendar")}</a>
                      {full && open
                        ? (["complete", "noShow", "cancel"] as const).map((tr) => (
                            <form key={tr} action={interviewStatusAction}>
                              {hidden("interviewId", iv.id)}
                              <input type="hidden" name="transition" value={tr} />
                              <button type="submit" className={secondaryButtonClass}>{t(`interviewActions.${tr}`)}</button>
                            </form>
                          ))
                        : null}
                    </div>
                    {full && open && isActive ? (
                      <details key={iv.updatedAt.toISOString()} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                        <summary className="cursor-pointer text-sm font-medium">{t("editInterview")}</summary>
                        <div className="mt-3">
                          <InterviewForm
                            locale={locale}
                            applicationId={app.id}
                            existing={{
                              id: iv.id,
                              version: iv.updatedAt.toISOString(),
                              type: iv.type,
                              scheduledAt: utcToZonedLocal(iv.scheduledAt),
                              durationMinutes: iv.durationMinutes,
                              location: iv.location ?? "",
                              meetingUrl: iv.meetingUrl ?? "",
                              interviewerIds: iv.interviewers.map((x) => x.userId),
                            }}
                            // من نُقل إلى شركة أخرى يبقى مسندًا حتى يزيله الأخصائي
                            staff={[...staff.map((s) => ({ id: s.id, name: `${who(s)} (${s.customRole ? (ar ? s.customRole.nameAr : s.customRole.nameEn) : tRoles(s.role)})` })), ...iv.interviewers.filter((x) => !staff.some((s) => s.id === x.userId)).map((x) => ({ id: x.userId, name: who(x.user) }))]}
                            minLocal={utcToZonedLocal(new Date())}
                            timeZone={APP_TIMEZONE}
                          />
                        </div>
                      </details>
                    ) : null}
                    {shown.length ? (
                      <ul className="space-y-2">
                        {shown.map((f) => {
                          const average = weightedAverage(f.scores);
                          return (
                            <li key={f.id} data-feedback className="space-y-1 rounded bg-slate-50 p-3 text-sm dark:bg-slate-900">
                              <p className="font-medium">
                                {who(f.interviewer)} · {"★".repeat(f.rating)} · {tEnums(`Recommendation.${f.recommendation}`)}
                              </p>
                              {f.scores.length ? (
                                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600 dark:text-slate-400">
                                  {f.scores.map((s) => (
                                    <li key={s.id}>
                                      {ar ? s.nameAr : s.nameEn}: <span className="font-medium">{s.score ?? t("notAssessed")}</span>
                                    </li>
                                  ))}
                                  {average !== null ? <li>{t("criteriaAverage", { value: format.number(average, { maximumFractionDigits: 1 }) })}</li> : null}
                                </ul>
                              ) : null}
                              {f.strengths ? <p dir="auto">{t("strengthsLabel", { text: f.strengths })}</p> : null}
                              {f.weaknesses ? <p dir="auto">{t("weaknessesLabel", { text: f.weaknesses })}</p> : null}
                              {f.addendum && f.addendumAt ? (
                                <p dir="auto" className="whitespace-pre-line">{t("addendumLabel", { date: dt(f.addendumAt), text: f.addendum })}</p>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                    {hiddenCount > 0 ? (
                      <p className="text-sm text-slate-600 dark:text-slate-400">{t("feedbackHidden", { count: hiddenCount })}</p>
                    ) : null}
                    {assigned && locked && !mine.addendum ? <AddendumForm locale={locale} interviewId={iv.id} /> : null}
                    {canRate ? (
                      <FeedbackForm
                        locale={locale}
                        interviewId={iv.id}
                        criteria={criteria.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn, score: c.score }))}
                        existing={mine ? { rating: mine.rating, recommendation: mine.recommendation, strengths: mine.strengths, weaknesses: mine.weaknesses } : undefined}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {full && isActive ? (
              <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold">{t("inviteTitle")}</h3>
                {readyInvite && app.job.hiringManager ? (
                  <ReadyInviteForm
                    locale={locale}
                    runId={readyInvite.id}
                    text={t("readyInvite", {
                      type: tEnums(`InterviewType.${app.job.interviewType}`),
                      minutes: t("minutes", { count: app.job.interviewMinutes }),
                      manager: who(app.job.hiringManager),
                    })}
                    place={[app.job.interviewLocation, app.job.interviewUrl].filter(Boolean).join(" · ")}
                    scheduled={readyInvite.status !== "SCHEDULED" ? undefined : readyInvite.runAt > new Date() ? t("readyInviteAt", { date: dt(readyInvite.runAt) }) : t("readyInviteWaiting")}
                  />
                ) : null}
                {invite ? (
                  <div data-invite={invite.status} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-900">
                    <div className="space-y-1">
                      <p className="font-medium">
                        {tEnums(`InterviewType.${invite.type}`)} · {invite.status === "OPEN" ? t("inviteOpen", { date: dt(invite.expiresAt) }) : t("inviteExpired")}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400" dir="auto">{invite.interviewers.map((i) => who(i.user)).join(t("listSeparator"))}</p>
                      {invite.status === "OPEN" ? (
                        <p className={freeSlots ? "text-slate-600 dark:text-slate-400" : "text-red-700 dark:text-red-400"}>{t("inviteSlots", { count: freeSlots })}</p>
                      ) : null}
                    </div>
                    <form action={cancelInviteAction}>
                      {hidden("applicationId", app.id)}
                      <button type="submit" className={secondaryButtonClass}>{t("cancelInvite")}</button>
                    </form>
                  </div>
                ) : null}
                <details open={invite?.status === "EXPIRED"} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <summary className="cursor-pointer text-sm font-medium">{t(invite ? "newInvite" : "inviteOpenForm")}</summary>
                  <div className="mt-3">
                    <InviteForm
                      locale={locale}
                      applicationId={app.id}
                      defaults={{ type: app.job.interviewType, minutes: app.job.interviewMinutes, location: app.job.interviewLocation ?? "", url: app.job.interviewUrl ?? "", interviewerId: app.job.hiringManager?.id }}
                      staff={staff.map((s) => ({ id: s.id, name: `${who(s)} (${s.customRole ? (ar ? s.customRole.nameAr : s.customRole.nameEn) : tRoles(s.role)})` }))} />
                  </div>
                </details>
                <h3 className="text-sm font-semibold">{t("scheduleTitle")}</h3>
                <InterviewForm
                  locale={locale}
                  applicationId={app.id}
                  staff={staff.map((s) => ({ id: s.id, name: `${who(s)} (${s.customRole ? (ar ? s.customRole.nameAr : s.customRole.nameEn) : tRoles(s.role)})` }))}
                  minLocal={utcToZonedLocal(new Date())}
                  timeZone={APP_TIMEZONE}
                />
              </div>
            ) : null}
          </Section>
        </div>

        {sees ? (
          <div className="space-y-6">
            {full ? <Section title={t("decision")}>
              <form action={rateAction} className="space-y-2">
                {hidden("applicationId", app.id)}
                <p className="text-sm font-medium">{t("rating")}</p>
                <div className="flex gap-1" role="group" aria-label={t("rating")}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="submit"
                      name="rating"
                      value={n}
                      aria-label={t("rateN", { n })}
                      aria-pressed={app.rating === n}
                      className={`text-2xl leading-none ${app.rating && n <= app.rating ? "text-amber-500" : "text-slate-300 dark:text-slate-700"}`}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </form>
              {isActive ? (
                <RejectForm locale={locale} applicationId={app.id} reasons={REJECTION_REASONS} />
              ) : app.status === "REJECTED" ? (
                <form action={reopenApplicationAction}>
                  {hidden("applicationId", app.id)}
                  <button type="submit" className={secondaryButtonClass}>{t("reopen")}</button>
                </form>
              ) : null}
            </Section> : app.rating ? (
              <Section title={t("rating")}>
                <p className="text-2xl leading-none text-amber-500" role="img" aria-label={t("rateN", { n: app.rating })}>{"★".repeat(app.rating)}</p>
              </Section>
            ) : null}

            {seesOffer ? <Section title={t("offer")}>
              {app.offer ? (
                <div className="space-y-1 text-sm">
                  <p>
                    <span className="font-medium">{format.number(app.offer.salary)} {app.offer.currency}</span>
                    {app.offer.startDate ? ` · ${t("startsOn", { date: format.dateTime(app.offer.startDate, { dateStyle: "medium", timeZone: "UTC" }) })}` : ""}
                  </p>
                  <p data-offer={offerExpired ? "EXPIRED" : app.offer.status} className={offerExpired ? "text-red-700 dark:text-red-400" : "text-slate-600 dark:text-slate-400"}>
                    {offerExpired ? t("offerExpired") : tEnums(`OfferStatus.${app.offer.status}`)}
                    {app.offer.status === "SENT" && app.offer.expiresAt ? ` · ${t("offerDeadline", { date: dt(app.offer.expiresAt) })}` : ""}
                  </p>
                  {app.offer.location ? <p data-offer-city>{t("offerCityLine", { city: cityName(app.offer.location, locale) })}</p> : null}
                  {app.offer.rangeReason ? <p dir="auto">{t("rangeReasonLabel", { reason: app.offer.rangeReason })}</p> : null}
                </div>
              ) : null}
              {isActive && app.offer?.status === "SENT" && app.offer.expiresAt ? <ExtendOfferForm locale={locale} applicationId={app.id} /> : null}
              {isActive && (!app.offer || app.offer.status === "DRAFT" || app.offer.status === "DECLINED" || offerExpired) && can(user, "offers.manage") ? (
                offerBlocked ? <p data-offer-blocked className="text-sm text-amber-800 dark:text-amber-300">{t("errors.requirementsMissing")}</p> :
                <OfferForm
                  range={{ min: app.job.salaryMin, max: app.job.salaryMax, currency: app.job.salaryCurrency ?? "SAR" }}
                  cities={places.length > 1 ? places.map((value) => ({ value, name: cityName(value, locale), accepted: app.cities.includes(value) })) : []}
                  locale={locale}
                  applicationId={app.id}
                  existing={app.offer ? { salary: app.offer.salary, currency: app.offer.currency, startDate: app.offer.startDate?.toISOString().slice(0, 10) ?? "", rangeReason: app.offer.rangeReason ?? "", city: app.offer.location && places.includes(app.offer.location) ? app.offer.location : "" } : undefined}
                />
              ) : null}
              {draftOffer && approval && (chainPending || approval.status === "REJECTED") ? <ApprovalProgress request={approval} /> : null}
              {isActive && app.offer?.status === "DRAFT" ? (
                chained ? (
                  chainPending ? null : <p className="text-sm text-slate-500">{t("offerStartChain")}</p>
                ) : can(user, "offers.approve") ? (
                  <SendOfferForm locale={locale} applicationId={app.id} version={app.offer.updatedAt.toISOString()} />
                ) : (
                  <p className="text-sm text-slate-500">{t("offerNeedsApproval")}</p>
                )
              ) : null}
            </Section> : null}

            {full || app.tags.length ? <Section title={t("tags")}>
              <div className="flex flex-wrap gap-2">
                {app.tags.map(({ tag }) => !full ? (
                  <span key={tag.id} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs dark:bg-slate-800" dir="auto">{tag.name}</span>
                ) : (
                  <form key={tag.id} action={removeTagAction} className="flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs dark:bg-slate-800">
                    {hidden("applicationId", app.id)}
                    <input type="hidden" name="tagId" value={tag.id} />
                    <span dir="auto">{tag.name}</span>
                    <button type="submit" aria-label={t("removeTag", { tag: tag.name })} className="text-slate-500 hover:text-red-600">×</button>
                  </form>
                ))}
              </div>
              {full ? <form action={addTagAction} className="flex gap-2">
                {hidden("applicationId", app.id)}
                <input name="tag" required maxLength={40} placeholder={t("tagPlaceholder")} aria-label={t("tagPlaceholder")} className={inputClass} />
                <button type="submit" className={secondaryButtonClass}>{t("add")}</button>
              </form> : null}
            </Section> : null}

            {(full && openToMessages(app.status)) || app.messages.length ? (
              <Section title={tMessages("title")}>
                {app.messages.length ? <MessageList mine="team" items={app.messages.map((m) => ({ ...m, name: m.fromCandidate ? who(p.user) : m.author ? who(m.author) : tMessages("team") }))} /> : null}
                {full && openToMessages(app.status) ? (
                  <>
                    {app.messages.some((m) => m.fromCandidate && !m.handledAt) ? (
                      <form action={closeMessagesAction} className="flex flex-wrap items-center gap-2 text-sm">
                        {hidden("applicationId", app.id)}
                        <input type="hidden" name="seen" value={app.messages.at(-1)!.createdAt.toISOString()} />
                        <span data-message-waiting className="text-amber-800 dark:text-amber-300">{tMessages("waiting")}</span>
                        <button type="submit" className="underline">{tMessages("noReply")}</button>
                      </form>
                    ) : null}
                    <MessageForm action={sendMessageAction} locale={locale} applicationId={app.id} seen={app.messages.at(-1)?.createdAt.toISOString()} label={tMessages("toCandidate")} templates={insertable} />
                    <p className="text-xs text-slate-500">{tMessages("staffHint")}</p>
                  </>
                ) : null}
              </Section>
            ) : null}

            {full || app.notes.length ? <Section title={t("notes")}>
              {full ? <NoteForm locale={locale} applicationId={app.id} /> : null}
              <ul className="space-y-3">
                {app.notes.map((n) => (
                  <li key={n.id} className="space-y-1 text-sm">
                    <p className="whitespace-pre-line" dir="auto">{n.body}</p>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      {who(n.author)} · {dt(n.createdAt)}
                      {full && n.authorId === user.id ? (
                        <form action={deleteNoteAction}>
                          {hidden("noteId", n.id)}
                          <button type="submit" className="underline hover:text-red-600">{t("delete")}</button>
                        </form>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </Section> : null}

            <Section title={t("activity")}>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                {activity.map((a) => (
                  <li key={a.id}>
                    <span className="font-medium text-slate-800 dark:text-slate-200">{a.actor ? who(a.actor) : t("system")}</span>
                    {" · "}
                    {t.has(`events.${a.action}`) ? t(`events.${a.action}`) : a.action}
                    {" · "}
                    {dt(a.createdAt)}
                  </li>
                ))}
              </ul>
            </Section>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Item({ label, value, ltr, link }: { label: string; value?: string | null; ltr?: boolean; link?: boolean }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd dir={ltr || link ? "ltr" : "auto"} className="text-start">
        {link ? (
          <a href={value} className="break-all underline" rel="noreferrer noopener" target="_blank">{value}</a>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}
