import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { respondOfferAction, withdrawAction } from "@/actions/candidate";
import { InterviewActions } from "@/components/candidate/interview-actions";
import { SlotPicker } from "@/components/candidate/slot-picker";
import { CompanyLogo } from "@/components/company-logo";
import { replyMessageAction } from "@/actions/messages";
import { MessageForm } from "@/components/message-form";
import { MessageList } from "@/components/message-list";
import { openToMessages } from "@/lib/message-rules";
import { db } from "@/lib/db";
import { listCompanies } from "@/lib/jobs";
import { cityName, cityNames } from "@/lib/cities";
import { isOfferExpired } from "@/lib/offers";
import { availableSlots, changeSlots, changeableWhere } from "@/lib/interviews";
import { APP_TIMEZONE } from "@/lib/zoned-time";
import { documentRetentionDays } from "@/lib/requirements";
import { NoticeBanner } from "@/components/privacy/notice-banner";
import { DocumentUpload } from "@/components/candidate/document-upload";
import { requireCandidate } from "@/lib/dal";
import { poolOptions, uncovered } from "@/lib/talent-options";
import { liveConsents } from "@/lib/talent-pool";
import { Link } from "@/i18n/navigation";
import { buttonClass, secondaryButtonClass } from "@/components/ui";
import { StatusBadge } from "@/components/ui-extra";

// ألوان الحالة كما يراها المتقدم
const STATUS_STYLE: Record<string, string> = {
  ACTIVE: "PENDING_APPROVAL",
  HIRED: "PUBLISHED",
  REJECTED: "CLOSED",
  WITHDRAWN: "DRAFT",
};

export default async function AccountPage({ searchParams }: PageProps<"/[locale]/account">) {
  const locale = await rootLocale();
  const { user, profile } = await requireCandidate(locale);
  const { applied, pool: poolResult } = await searchParams;
  await connection();
  const now = new Date();
  const [t, tMessages, tEnums, format, companies, applications] = await Promise.all([
    getTranslations("Account"),
    getTranslations("Messages"),
    getTranslations("Enums"),
    getFormatter(),
    listCompanies(),
    db.application.findMany({
      where: { profileId: profile.id },
      orderBy: { submittedAt: "desc" },
      include: {
        job: {
          select: {
            titleAr: true,
            titleEn: true,
            slug: true,
            companyId: true,
            company: { select: { nameAr: true, nameEn: true, logo: true } },
            // بنود التحقق الداخلية لا تُجلب هنا
            stages: { orderBy: { order: "asc" }, select: { order: true, requirements: { where: { type: "DOCUMENT" }, orderBy: { order: "asc" } } } },
          },
        },
        stage: { select: { kind: true, order: true } },
        requirements: { select: { id: true, requirementId: true, status: true, comment: true, fileName: true } },
        interviews: {
          where: { scheduledAt: { gt: now }, status: { in: ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] } },
          orderBy: { scheduledAt: "asc" },
          select: { id: true, type: true, scheduledAt: true, durationMinutes: true, location: true, meetingUrl: true, status: true, updatedAt: true },
        },
        messages: { orderBy: { createdAt: "asc" }, select: { id: true, fromCandidate: true, body: true, createdAt: true } },
        invites: { where: { status: "OPEN", expiresAt: { gt: now } }, include: { interviewers: { select: { userId: true } } } },
        // المتقدم يرى العرض بعد اعتماده وإرساله فقط
        offer: { where: { status: { in: ["SENT", "ACCEPTED", "DECLINED"] } }, omit: { rangeReason: true } },
      },
    }),
  ]);
  const ar = locale === "ar";
  // من لم يُختر يُعرض عليه البقاء لوظائف قادمة، ما لم تشمله موافقة قائمة
  const poolTargets = uncovered(await poolOptions(locale), await liveConsents(profile.id)).map((o) => o.target);
  const poolOffer = applications.some((a) => a.status === "REJECTED" && poolTargets.includes(a.job.companyId));
  // المتصفح يستلم الأوقات فقط
  const retention = documentRetentionDays();
  const documentsOf = (a: (typeof applications)[number]) =>
    a.status === "ACTIVE" ? a.job.stages.filter((s) => s.order <= (a.stage?.order ?? 0)).flatMap((s) => s.requirements).map((r) => ({ ...r, item: a.requirements.find((i) => i.requirementId === r.id) })) : [];
  const iso = (slots: Date[]) => slots.map((s) => s.toISOString());
  const open = applications.filter((a) => a.status === "ACTIVE").flatMap((a) => a.invites.map((i) => ({ ...i, companyId: a.job.companyId })));
  const changeable = await db.interview.findMany({ where: changeableWhere(profile.id, now), include: { interviewers: { select: { userId: true } }, invite: { select: { until: true } }, application: { select: { job: { select: { companyId: true } } } } } });
  const slotsOf = new Map([
    ...(await Promise.all(
      open.map(async (i) => [i.id, iso(await availableSlots({ companyId: i.companyId, interviewerIds: i.interviewers.map((x) => x.userId), profileId: profile.id, durationMinutes: i.durationMinutes, until: i.until }))] as const),
    )),
    ...(await Promise.all(changeable.map(async (i) => [i.id, iso(await changeSlots(i, profile.id))] as const))),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-bold">{t("welcome", { name: user.name ?? user.email })}</h1>
        <Link href="/account/profile" className={secondaryButtonClass}>{t("profileLink")}</Link>
      </div>

      <NoticeBanner locale={locale} profileId={profile.id} />

      {applied ? (
        <p role="status" className="rounded-md bg-green-50 px-4 py-3 text-green-800 dark:bg-green-950 dark:text-green-300">
          {t("applied")}
        </p>
      ) : null}
      {poolResult === "missed" ? (
        <p role="status" className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {t.rich("poolMissed", { link: (text) => <Link href="/account/profile#talent-pool" className="font-medium underline">{text}</Link> })}
        </p>
      ) : null}

      {poolOffer ? (
        <p data-pool-offer className="rounded-md bg-slate-50 px-4 py-3 text-sm dark:bg-slate-900">
          {t.rich("poolOffer", { link: (text) => <Link href="/account/profile#talent-pool" className="font-medium underline">{text}</Link> })}
        </p>
      ) : null}

      <section className="space-y-4">
        <h2 className="text-xl font-semibold">{t("applications")}</h2>
        {applications.length === 0 ? (
          <div className="space-y-4 rounded-xl border border-dashed border-slate-300 p-6 dark:border-slate-700">
            <p className="text-slate-600 dark:text-slate-400">{t("noApplications")}</p>
            <Link href="/careers" className={buttonClass}>{t("browse")}</Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {applications.map((a) => (
              <li key={a.id} className="space-y-4 rounded-xl border border-slate-200 p-5 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <Link href={`/careers/${a.job.slug}`} className="font-semibold hover:underline">
                    {ar ? a.job.titleAr : a.job.titleEn}
                  </Link>
                  <p className="text-sm text-slate-500">
                    {companies.length > 1 ? `${ar ? a.job.company.nameAr : a.job.company.nameEn} · ` : ""}
                    {t("colDate")}: {format.dateTime(a.submittedAt, { dateStyle: "medium" })}
                  </p>
                  {a.cities.length ? <p data-cities className="text-sm text-slate-500">{t("acceptedCities", { cities: cityNames(a.cities, locale) })}</p> : null}
                  {a.status === "ACTIVE" && a.stage ? (
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {/* أسماء المراحل داخلية، فيرى المتقدم وصفًا عامًا لها */}
                      {t("stage", { stage: t(`stageKind.${a.stage.kind}`) })}
                    </p>
                  ) : null}
                  {a.rejectionReason === "knockout" ? (
                    <p className="text-sm text-slate-600 dark:text-slate-400">{t("knockoutNote")}</p>
                  ) : null}
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={STATUS_STYLE[a.status]} label={t(`status.${a.status}`)} />
                  {a.status === "ACTIVE" ? (
                    <form action={withdrawAction}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="applicationId" value={a.id} />
                      <button type="submit" className={secondaryButtonClass}>{t("withdraw")}</button>
                    </form>
                  ) : null}
                </div>
              </div>
              {a.status === "ACTIVE"
                ? a.invites.map((i) => (
                    <div key={i.id} data-invite={i.id} className="space-y-3 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-900">
                      <p className="font-medium">{t("inviteTitle", { type: tEnums(`InterviewType.${i.type}`) })}</p>
                      <p className="text-slate-600 dark:text-slate-400">
                        {t("duration", { count: i.durationMinutes })} · {t("inviteDeadline", { date: format.dateTime(i.expiresAt, { dateStyle: "full", timeStyle: "short" }) })} · {t("slotZone", { tz: APP_TIMEZONE })}
                      </p>
                      <SlotPicker locale={locale} id={i.id} mode="book" slots={slotsOf.get(i.id) ?? []} />
                    </div>
                  ))
                : null}
              {a.status === "ACTIVE"
                ? a.interviews.map((iv) => (
                    <div key={iv.id} data-interview={iv.id} className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-900">
                      <p className="font-medium">
                        {t("interviewOn", {
                          type: tEnums(`InterviewType.${iv.type}`),
                          date: format.dateTime(iv.scheduledAt, { dateStyle: "full", timeStyle: "short" }),
                        })}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        {t("duration", { count: iv.durationMinutes })}
                        {iv.location ? <> · <span dir="auto">{iv.location}</span></> : null}
                        {iv.meetingUrl ? <> · <a href={iv.meetingUrl} className="underline" rel="noreferrer noopener" target="_blank">{t("meetingLink")}</a></> : null}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">{tEnums(`InterviewStatus.${iv.status}`)}</p>
                      <InterviewActions locale={locale} interviewId={iv.id} version={iv.updatedAt.toISOString()} confirmed={iv.status === "CONFIRMED"} />
                      {slotsOf.has(iv.id) ? (
                        <details className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                          <summary className="cursor-pointer font-medium">{t("changeTitle")}</summary>
                          <div className="mt-3 space-y-3">
                            <p className="text-slate-600 dark:text-slate-400">{t("changeHint")}</p>
                            <SlotPicker locale={locale} id={iv.id} mode="change" slots={slotsOf.get(iv.id)!} />
                          </div>
                        </details>
                      ) : null}
                    </div>
                  ))
                : null}
              {a.messages.length ? (
                <div data-messages className="space-y-3 rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-700">
                  <h3 className="font-medium">{tMessages("title")}</h3>
                  <MessageList mine="candidate" items={a.messages.map((m) => ({ ...m, name: m.fromCandidate ? tMessages("you") : tMessages("team") }))} />
                  {openToMessages(a.status) ? <MessageForm action={replyMessageAction} locale={locale} applicationId={a.id} label={tMessages("toTeam")} /> : <p className="text-slate-500">{tMessages("ended")}</p>}
                </div>
              ) : null}
              {documentsOf(a).length ? (
                <div data-documents className="space-y-3 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-900">
                  <div className="space-y-1">
                    <p className="font-medium">{t("documentsTitle")}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{t("documentsHint")} {retention ? t("documentsRetention", { days: retention }) : ""}</p>
                  </div>
                  <ul className="space-y-3">
                    {documentsOf(a).map(({ item, ...r }) => (
                      <li key={r.id} data-document={item?.status ?? "MISSING"} className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                        <p>
                          <span className="font-medium">{ar ? r.nameAr : r.nameEn}</span>
                          <span className="text-slate-600 dark:text-slate-400"> · {t(r.mandatory ? "documentMandatory" : "documentOptional")} · {t(`documentStatus.${item?.status ?? "MISSING"}`)}</span>
                        </p>
                        {item?.status === "REJECTED" && item.comment ? <p className="text-amber-800 dark:text-amber-300" dir="auto">{item.comment}</p> : null}
                        {item?.fileName ? <a href={`/api/documents/${item.id}`} className="break-all underline" dir="auto">{item.fileName}</a> : null}
                        {item?.status === "ACCEPTED" || item?.status === "WAIVED" ? null : <DocumentUpload locale={locale} applicationId={a.id} requirementId={r.id} name={ar ? r.nameAr : r.nameEn} replace={!!item?.fileName} />}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {a.offer ? (
                <div className="space-y-2 rounded-lg border border-green-200 bg-green-50 p-4 text-sm dark:border-green-900 dark:bg-green-950">
                  {a.job.company.logo ? <CompanyLogo logo={a.job.company.logo} name={ar ? a.job.company.nameAr : a.job.company.nameEn} /> : null}
                  <p className="font-semibold">{t("offerTitle")}</p>
                  <p>
                    {t("offerSalary", { amount: format.number(a.offer.salary), currency: a.offer.currency })}
                    {a.offer.startDate ? ` · ${t("offerStart", { date: format.dateTime(a.offer.startDate, { dateStyle: "medium", timeZone: "UTC" }) })}` : ""}
                    {a.offer.location ? ` · ${t("offerCity", { city: cityName(a.offer.location, locale) })}` : ""}
                  </p>
                  {a.offer.status === "SENT" && a.offer.expiresAt && a.status === "ACTIVE" && !isOfferExpired(a.offer, now) ? (
                    <p>{t("offerDeadline", { date: format.dateTime(a.offer.expiresAt, { dateStyle: "full", timeStyle: "short" }) })}</p>
                  ) : null}
                  {a.offer.status === "SENT" && a.status === "ACTIVE" && !isOfferExpired(a.offer, now) ? (
                    <div className="flex gap-2">
                      {(["accept", "decline"] as const).map((answer) => (
                        <form key={answer} action={respondOfferAction}>
                          <input type="hidden" name="locale" value={locale} />
                          <input type="hidden" name="applicationId" value={a.id} />
                          <input type="hidden" name="answer" value={answer} />
                          <button type="submit" className={answer === "accept" ? buttonClass : secondaryButtonClass}>
                            {t(answer === "accept" ? "acceptOffer" : "declineOffer")}
                          </button>
                        </form>
                      ))}
                    </div>
                  ) : (
                    <p>{isOfferExpired(a.offer, now) ? t("offerExpired") : tEnums(`OfferStatus.${a.offer.status}`)}</p>
                  )}
                </div>
              ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
