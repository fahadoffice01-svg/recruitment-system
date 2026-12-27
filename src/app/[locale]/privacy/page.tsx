import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { NoticeBody } from "@/components/privacy/notice-body";
import { Link } from "@/i18n/navigation";
import { db } from "@/lib/db";
import { listCompanies, pick } from "@/lib/jobs";
import { currentNotice } from "@/lib/privacy";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Privacy");
  return { title: t("title") };
}

/** إشعار الخصوصية للعموم، وأي نسخة سابقة برقمها ليراجعها من وافق عليها */
export default async function PrivacyPage({ searchParams }: PageProps<"/[locale]/privacy">) {
  const t = await getTranslations("Privacy");
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <Suspense fallback={null}>
        <Notice searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Notice({ searchParams }: { searchParams: PageProps<"/[locale]/privacy">["searchParams"] }) {
  await connection();
  const [locale, { version }, t, format, current, companies] = await Promise.all([rootLocale(), searchParams, getTranslations("Privacy"), getFormatter(), currentNotice(), listCompanies()]);
  const number = version === undefined ? current.number : /^\d{1,6}$/.test(String(version)) ? Number(version) : 0;
  const notice = number === current.number ? current : await db.privacyNotice.findUnique({ where: { number } });
  if (!notice) notFound();
  return (
    <>
      <div className="space-y-1 text-sm text-slate-600 dark:text-slate-400">
        <p>{t("version", { number: notice.number, date: format.dateTime(notice.publishedAt, { dateStyle: "long" }) })}</p>
        {companies.length ? <p>{t("companies", { names: format.list(companies.map((c) => pick(c, "name", locale!))) })}</p> : null}
        {notice.number !== current.number ? (
          <p>
            {t("old")} <Link href="/privacy" className="underline">{t("viewCurrent")}</Link>
          </p>
        ) : null}
      </div>
      <NoticeBody body={locale === "ar" ? notice.bodyAr : notice.bodyEn} />
      {notice.contact ? (
        <p>
          {t("contact")}: <a href={`mailto:${notice.contact}`} dir="ltr" className="font-medium underline">{notice.contact}</a>
        </p>
      ) : (
        <p>{t("noContact")}</p>
      )}
    </>
  );
}
