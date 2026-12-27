import { connection } from "next/server";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { NoticeForm } from "@/components/privacy/notice-form";
import { Section } from "@/components/ui-extra";
import { Link } from "@/i18n/navigation";
import { requireRole } from "@/lib/dal";
import { db } from "@/lib/db";
import { currentNotice } from "@/lib/privacy";
import { documentRetentionDays, retentionMonths } from "@/lib/requirements";

/** إشعار الخصوصية: لمدير النظام فقط، لأنه يخص كل الشركات وله أثر نظامي */
export default async function PrivacySettingsPage() {
  const locale = await rootLocale();
  await requireRole(locale, ["ADMIN"]);
  await connection();
  const [t, format, notice] = await Promise.all([getTranslations("Privacy"), getFormatter(), currentNotice()]);
  const [versions, recorded] = await Promise.all([
    db.privacyNotice.findMany({ orderBy: { number: "desc" }, select: { id: true, number: true, publishedAt: true, publishedBy: { select: { name: true, email: true } } } }),
    // متقدمون لا سجلات، فمن تقدم إلى ثلاث وظائف يُعد مرة
    db.$queryRaw<{ noticeId: string; people: number }[]>`SELECT "noticeId", COUNT(DISTINCT "profileId")::int AS "people" FROM "PrivacyConsent" GROUP BY "noticeId"`,
  ]);
  const people = (id: string) => recorded.find((r) => r.noticeId === id)?.people ?? 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("settingsIntro")}</p>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("retention", { months: retentionMonths() ?? 0, days: documentRetentionDays() ?? 0 })}</p>
      </div>
      {notice.number === 1 ? (
        <section data-draft className="space-y-1 rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm dark:border-amber-900 dark:bg-amber-950">
          <h2 className="font-semibold">{t("draftTitle")}</h2>
          <p>{t("draftBody")}</p>
        </section>
      ) : null}
      <Section title={t("version", { number: notice.number, date: format.dateTime(notice.publishedAt, { dateStyle: "medium" }) })}>
        {/* تبقى رسالة النجاح بعد النشر، والحقول تحمل ما نُشر */}
        <NoticeForm locale={locale!} notice={{ id: notice.id, bodyAr: notice.bodyAr, bodyEn: notice.bodyEn, contact: notice.contact }} />
      </Section>
      <Section title={t("versions")}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-slate-600 dark:text-slate-400">
              <tr>{(["colVersion", "colDate", "colBy", "colConsents"] as const).map((c) => <th key={c} className="py-2 pe-4 text-start font-medium">{t(c)}</th>)}</tr>
            </thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.id} data-version={v.number} className="border-t border-slate-200 dark:border-slate-800">
                  <td className="py-2 pe-4"><Link href={`/privacy?version=${v.number}`} className="underline">{v.number}</Link></td>
                  <td className="py-2 pe-4">{format.dateTime(v.publishedAt, { dateStyle: "medium", timeStyle: "short" })}</td>
                  <td className="py-2 pe-4">{v.publishedBy ? (v.publishedBy.name ?? v.publishedBy.email) : v.number === 1 ? t("system") : "–"}</td>
                  <td className="py-2 pe-4">{format.number(people(v.id))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
