import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { requireRole } from "@/lib/dal";
import { STAFF_ROLES } from "@/lib/roles";

export default async function DashboardPage() {
  const user = await requireRole(await rootLocale(), STAFF_ROLES);
  const [t, tRoles] = await Promise.all([getTranslations("Dashboard"), getTranslations("Roles")]);

  return (
    <div className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="text-3xl font-bold">{t("welcome", { name: user.name ?? user.email })}</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-400">
        {t("roleLabel", { role: tRoles(user.role) })}
      </p>
      <p className="mt-8 rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700 dark:text-slate-400">
        {t("overviewBody")}
      </p>
    </div>
  );
}
