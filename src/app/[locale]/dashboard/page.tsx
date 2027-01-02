import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { requireRole } from "@/lib/dal";
import { STAFF_ROLES } from "@/lib/roles";
import { getWorkQueues, type QueueKey } from "@/lib/overview";
import { systemNeedsAttention } from "@/lib/system";
import { slaDays } from "@/lib/sla";
import { Link } from "@/i18n/navigation";

const URGENT: QueueKey[] = ["feedbackDue", "stuck", "reschedules"];

/** الصفحة الأولى للموظف: ما ينتظر إجراءً منه اليوم */
export default async function DashboardPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  await connection();
  const [t, tRoles, format, queues, system] = await Promise.all([
    getTranslations("Dashboard"),
    getTranslations("Roles"),
    getFormatter(),
    getWorkQueues(user),
    user.role === "ADMIN" ? systemNeedsAttention() : null,
  ]);
  const ar = locale === "ar";

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-6 py-12">
      <div>
        <h1 className="text-3xl font-bold">{t("welcome", { name: user.name ?? user.email })}</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-400">{t("roleLabel", { role: user.customRole ? (ar ? user.customRole.nameAr : user.customRole.nameEn) : tRoles(user.role) })}</p>
      </div>
      {system?.attention ? (
        <p data-system-alert className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          {system.undelivered ? t("systemUndelivered", { count: system.undelivered }) : t("systemAlert")} <Link href="/dashboard/system" className="font-medium underline">{t("systemOpen")}</Link>
        </p>
      ) : null}
      {queues.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700 dark:text-slate-400">{t("allClear")}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {queues.map((q) => (
            <section key={q.key} data-queue={q.key} className="flex flex-col rounded-xl border border-slate-200 p-5 dark:border-slate-800">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-semibold">{t(`queues.${q.key}.title`)}</h2>
                <span
                  data-count
                  className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${URGENT.includes(q.key) ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"}`}
                >
                  {format.number(q.count)}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">{t(`queues.${q.key}.hint`, { days: slaDays() })}</p>
              <ul className="mt-3 flex-1 divide-y divide-slate-200 dark:divide-slate-800">
                {q.items.map((item) => {
                  const job = ar ? item.jobAr : item.jobEn;
                  return (
                    <li key={item.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                      <div className="min-w-0">
                        <Link href={item.href} className="block truncate font-medium hover:underline" dir="auto">{item.title || job}</Link>
                        {item.title ? <p className="truncate text-xs text-slate-500">{job}</p> : null}
                      </div>
                      <span className="shrink-0 text-xs text-slate-500">
                        {q.key === "upcoming" || q.key === "reschedules"
                          ? format.dateTime(item.date, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
                          : format.dateTime(item.date, { dateStyle: "medium" })}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {q.allHref && q.count > q.items.length ? (
                <Link href={q.allHref} className="mt-3 text-sm font-medium underline">{t("viewAll")}</Link>
              ) : null}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
