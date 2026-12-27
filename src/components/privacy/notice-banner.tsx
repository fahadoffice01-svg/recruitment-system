import { getFormatter, getTranslations } from "next-intl/server";
import { acknowledgeNoticeAction } from "@/actions/privacy";
import { buttonClass, secondaryButtonClass } from "@/components/ui";
import { Link } from "@/i18n/navigation";
import { db } from "@/lib/db";
import { noticeToAcknowledge } from "@/lib/privacy";

/** إبلاغ المتقدم بإشعار لم يطلع عليه. لا يمنعه من متابعة طلباته */
export async function NoticeBanner({ locale, profileId }: { locale: string; profileId: string }) {
  const [t, notice] = await Promise.all([getTranslations("Privacy"), noticeToAcknowledge(profileId)]);
  if (!notice) return null;
  return (
    <section data-notice={notice.number} className="space-y-3 rounded-xl border border-sky-200 bg-sky-50 p-5 text-sm dark:border-sky-900 dark:bg-sky-950">
      <h2 className="font-semibold">{t(notice.number === 1 ? "bannerFirst" : "bannerTitle")}</h2>
      <p>{t("bannerBody")}</p>
      <form action={acknowledgeNoticeAction} className="flex flex-wrap gap-2">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="noticeId" value={notice.id} />
        <Link href={`/privacy?version=${notice.number}`} className={secondaryButtonClass}>{t("read")}</Link>
        <button type="submit" className={buttonClass}>{t("acknowledge")}</button>
      </form>
    </section>
  );
}

/** ما وافق عليه المتقدم أو اطلع عليه، بنسخته وتاريخه */
export async function ConsentHistory({ locale, profileId }: { locale: string; profileId: string }) {
  const ar = locale === "ar";
  const [t, format, consents, profile] = await Promise.all([
    getTranslations("Privacy"),
    getFormatter(),
    db.privacyConsent.findMany({
      where: { profileId },
      orderBy: { createdAt: "desc" },
      select: { id: true, event: true, createdAt: true, notice: { select: { number: true } }, application: { select: { job: { select: { titleAr: true, titleEn: true } } } } },
    }),
    db.candidateProfile.findUniqueOrThrow({ where: { id: profileId }, select: { privacyConsentAt: true } }),
  ]);
  const legacy = profile.privacyConsentAt && !consents.some((c) => c.event === "REGISTERED") ? profile.privacyConsentAt : null;
  const date = (d: Date) => format.dateTime(d, { dateStyle: "medium", timeStyle: "short" });
  if (!consents.length && !legacy) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{t("history")}</summary>
      <ul data-consents className="mt-3 space-y-2 text-slate-600 dark:text-slate-400">
        {consents.map((c) => (
          <li key={c.id}>
            {t(`event.${c.event}`)}
            {c.application ? <> · <span dir="auto">{ar ? c.application.job.titleAr : c.application.job.titleEn}</span></> : null} ·{" "}
            <Link href={`/privacy?version=${c.notice.number}`} className="underline">{t("historyRow", { number: c.notice.number })}</Link> · {date(c.createdAt)}
          </li>
        ))}
        {legacy ? <li>{t("legacy")} · {date(legacy)}</li> : null}
      </ul>
    </details>
  );
}
