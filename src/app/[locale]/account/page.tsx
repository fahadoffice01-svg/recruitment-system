import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { requireRole } from "@/lib/dal";

export default async function AccountPage() {
  const user = await requireRole(await rootLocale(), ["CANDIDATE"]);
  const t = await getTranslations("Account");

  return (
    <div className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="text-3xl font-bold">{t("welcome", { name: user.name ?? user.email })}</h1>
      <section className="mt-10 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
        <h2 className="text-xl font-semibold">{t("applications")}</h2>
        <p className="mt-3 text-slate-600 dark:text-slate-400">{t("noApplications")}</p>
      </section>
    </div>
  );
}
