import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { deleteBusyAction } from "@/actions/availability";
import { secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { loadHours, type Hours } from "@/lib/company-settings";
import { db } from "@/lib/db";
import { settingsPage } from "@/lib/scope-guard";
import { ScopeBadge, SettingsScope } from "@/components/settings/scope";
import { STAFF_ROLES, canApproveJobs } from "@/lib/roles";
import { minuteToTime } from "@/lib/slots";
import { APP_TIMEZONE } from "@/lib/zoned-time";
import { BusyForm, HoursForm } from "./forms";

/** أوقات الموظف للمقابلات، وأوقات الشركة الافتراضية لمدير التوظيف */
export default async function AvailabilityPage({ searchParams }: PageProps<"/[locale]/dashboard/availability">) {
  const locale = await rootLocale();
  const { user, companyId, companies, tabs } = await settingsPage(locale, STAFF_ROLES, searchParams);
  await connection();
  const [t, format, me, hoursOf, busy] = await Promise.all([
    getTranslations("Availability"),
    getFormatter(),
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { customAvailability: true, availability: true } }),
    loadHours([user.companyId, companyId]),
    db.busyTime.findMany({ where: { userId: user.id, endsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" } }),
  ]);
  const hours = (rows: Hours[]) => rows.map((w) => ({ weekday: w.weekday, start: minuteToTime(w.startMinute), end: minuteToTime(w.endMinute) }));
  const shared = hoursOf(companyId);
  const dt = (d: Date) => format.dateTime(d, { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-12">
      <div>
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-400">{t("subtitle", { tz: APP_TIMEZONE })}</p>
      </div>
      <Section title={t("myHours")}>
        <HoursForm scope="mine" hours={hours(me.customAvailability ? me.availability : hoursOf(user.companyId).hours)} useCompany={!me.customAvailability} />
      </Section>
      <Section title={t("busy")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("busyHint")}</p>
        {busy.length ? (
          <ul className="space-y-2 text-sm">
            {busy.map((b) => (
              <li key={b.id} data-busy className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  {t("busyRange", { from: dt(b.startsAt), to: dt(b.endsAt) })}
                  {b.note ? <span className="ms-2 text-slate-500" dir="auto">{b.note}</span> : null}
                </span>
                <form action={deleteBusyAction}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="busyId" value={b.id} />
                  <button type="submit" className={secondaryButtonClass}>{t("remove")}</button>
                </form>
              </li>
            ))}
          </ul>
        ) : null}
        <BusyForm timeZone={APP_TIMEZONE} />
      </Section>
      {canApproveJobs(user.role) ? (
        <Section title={t("companyHours")}>
          <p className="text-sm text-slate-600 dark:text-slate-400">{t("companyHint")}</p>
          <SettingsScope path="/dashboard/availability" tabs={tabs} companies={companies} companyId={companyId} />
          <ScopeBadge companyId={companyId} own={shared.own} />
          <HoursForm key={companyId} scope="company" companyId={companyId} hours={hours(shared.hours)} useCompany={!!companyId && !shared.own} />
        </Section>
      ) : null}
    </div>
  );
}
