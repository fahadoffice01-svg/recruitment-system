import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { leaveByLinkAction } from "@/actions/talent-pool";
import { buttonClass } from "@/components/ui";
import { Link } from "@/i18n/navigation";
import { isLeaveToken } from "@/lib/talent-token";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("TalentPool");
  return { title: t("leaveTitle"), robots: { index: false }, referrer: "no-referrer" };
}

/** مغادرة بنك المواهب من رابط الرسالة */
export default async function LeavePage({ searchParams }: PageProps<"/[locale]/talent-pool/leave">) {
  const t = await getTranslations("TalentPool");
  return (
    <div className="mx-auto max-w-xl space-y-6 px-6 py-16">
      <h1 className="text-2xl font-bold">{t("leaveTitle")}</h1>
      <Suspense fallback={null}>
        <Leave searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Leave({ searchParams }: Pick<PageProps<"/[locale]/talent-pool/leave">, "searchParams">) {
  const [t, locale, { p, t: token, done }] = await Promise.all([getTranslations("TalentPool"), rootLocale(), searchParams]);
  if (done) return <p role="status">{t("leaveDone")}</p>;
  if (typeof p !== "string" || typeof token !== "string" || !isLeaveToken(p, token, process.env.AUTH_SECRET ?? "")) {
    return <p>{t.rich("leaveInvalid", { link: (text) => <Link href="/account/profile" className="underline">{text}</Link> })}</p>;
  }
  return (
    <form action={leaveByLinkAction} className="space-y-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="p" value={p} />
      <input type="hidden" name="t" value={token} />
      <p>{t("leaveBody")}</p>
      <button type="submit" className={buttonClass}>{t("leave")}</button>
    </form>
  );
}
