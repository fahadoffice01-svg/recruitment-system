import { getTranslations } from "next-intl/server";
import { rulesReaching } from "@/lib/company-settings";
import { db } from "@/lib/db";
import { Link } from "@/i18n/navigation";
import { secondaryButtonClass } from "@/components/ui";
import { ScopeBadge } from "@/components/settings/scope";
import { Section } from "@/components/ui-extra";

/** القواعد المضافة في صفحة الأتمتة. في صفحة الشركة: قواعدها، ثم قواعد المجموعة السارية عليها للعلم */
export async function CustomRules({ locale, companyId }: { locale: string; companyId: string | null }) {
  const [t, saved] = await Promise.all([
    getTranslations("Automation"),
    db.customRule.findMany({
      where: { archivedAt: null, OR: [{ companyId }, ...(companyId ? [{ companyId: null, active: true }] : [])] },
      orderBy: [{ companyId: "asc" }, { createdAt: "asc" }],
      include: { _count: { select: { runs: { where: { status: "SUGGESTED", ...(companyId ? { job: { companyId } } : {}) } } } } },
    }),
  ]);
  const rules = await rulesReaching(companyId, saved);
  return (
    <Section title={t("custom.title")}>
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("custom.intro")}</p>
      {rules.length === 0 ? <p className="text-sm text-slate-500">{t("custom.empty")}</p> : null}
      <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
        {rules.map((r) => (
          <li key={r.id} data-custom-rule={r.active ? "active" : "stopped"} className="flex flex-wrap items-baseline justify-between gap-2 py-3">
            <span>
              {r.companyId === companyId ? (
                <Link href={`/dashboard/settings/automation/custom/${r.id}`} className="font-medium hover:underline" dir="auto">{locale === "ar" ? r.nameAr : r.nameEn}</Link>
              ) : (
                <span className="font-medium" dir="auto">{locale === "ar" ? r.nameAr : r.nameEn}</span>
              )}{" "}
              <ScopeBadge companyId={companyId} own={r.companyId === companyId} />
              <span className="block text-slate-600 dark:text-slate-400">
                {t(`custom.events.${r.event}`, { days: r.waitDays ?? 0 })} · {t(`custom.actions.${r.action}`, { tag: r.tag ?? "" })}
              </span>
            </span>
            <span className="text-xs text-slate-500">
              {r.active ? t(`custom.modes.${r.mode}`) : t("custom.stopped")}
              {r._count.runs ? ` · ${t("custom.pendingCount", { count: r._count.runs })}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <Link href={`/dashboard/settings/automation/custom/new${companyId ? `?company=${companyId}` : ""}`} className={secondaryButtonClass}>{t("custom.new")}</Link>
    </Section>
  );
}
