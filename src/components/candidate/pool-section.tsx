import { getFormatter, getTranslations } from "next-intl/server";
import { leavePoolAction } from "@/actions/talent-pool";
import { PoolForm } from "@/components/candidate/pool-form";
import { secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { poolOptions, uncovered } from "@/lib/talent-options";
import { GROUP, RENEW_DAYS, liveConsents } from "@/lib/talent-pool";

/** بنك المواهب في ملف المتقدم: ما وافق عليه ومدته، والمغادرة والتمديد والانضمام */
export async function PoolSection({ locale, profileId }: { locale: string; profileId: string }) {
  const [t, format, live, options] = await Promise.all([getTranslations("TalentPool"), getFormatter(), liveConsents(profileId), poolOptions(locale)]);
  const open = uncovered(options, live);
  if (!live.length && !open.length) return null;
  const soon = new Date().getTime() + RENEW_DAYS * 24 * 3600 * 1000;
  return (
    <div id="talent-pool" className="scroll-mt-6">
      <Section title={t("title")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
        {live.length ? (
          <ul className="space-y-4">
            {live.map((c) => {
              const same = options.filter((o) => o.target === (c.companyId ?? GROUP));
              return (
                <li key={c.id} data-pool={c.companyId ?? GROUP} className="space-y-3 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p>
                      <span className="font-medium">{c.company ? (locale === "ar" ? c.company.nameAr : c.company.nameEn) : t("group")}</span>
                      <span className="text-slate-600 dark:text-slate-400"> · {t("until", { date: format.dateTime(c.expiresAt, { dateStyle: "medium" }) })}</span>
                    </p>
                    <form action={leavePoolAction}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="consentId" value={c.id} />
                      <button type="submit" className={secondaryButtonClass}>{t("leave")}</button>
                    </form>
                  </div>
                  {same.length && c.expiresAt.getTime() <= soon ? <PoolForm key={c.id} options={same} renew /> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {open.length ? <PoolForm key={live.map((c) => c.id).join()} options={open} /> : null}
      </Section>
    </div>
  );
}
