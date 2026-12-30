import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { deleteBusyAction, deleteHolidayAction } from "@/actions/availability";
import { secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { loadHolidays, loadHours, type Hours } from "@/lib/company-settings";
import { db } from "@/lib/db";
import { settingsPage } from "@/lib/scope-guard";
import { ScopeBadge, SettingsScope } from "@/components/settings/scope";
import { STAFF_ROLES, can } from "@/lib/roles";
import { minuteToTime } from "@/lib/slots";
import { occurrence } from "@/lib/holidays";
import { OPEN_INTERVIEW } from "@/lib/interviews";
import { applicationScope } from "@/lib/scope";
import { APP_TIMEZONE, endOfZonedDay, zonedDay, zonedLocalToUtc } from "@/lib/zoned-time";
import { BusyForm, HolidayForm, HoursForm } from "./forms";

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

  const manages = can(user, "settings.manage");
  const viewed = manages ? companyId : user.companyId;
  const now = new Date();
  const today = zonedDay(now);
  // إجازات المجموعة ومعها إجازات الشركة المعروضة، من الأقدم. ما انتهى قريبًا يبقى ظاهرًا لأنه يدخل في حساب التأخر، وقد يُحذف إن أُدخل خطأً
  const oldest = zonedDay(new Date(now.getTime() - 90 * 86_400_000));
  const upcoming = (await loadHolidays()).rows
    .filter((h) => !h.companyId || h.companyId === viewed)
    .flatMap((h) => ({ ...h, next: occurrence(h, today) ?? (h.endsOn >= oldest ? { startsOn: h.startsOn, endsOn: h.endsOn } : null) }))
    .flatMap((h) => (h.next ? [{ ...h, next: h.next }] : []))
    .sort((a, b) => a.next.startsOn.localeCompare(b.next.startsOn));
  // إضافة إجازة لا تلغي ما حُجز فيها، فيُنبَّه المدير إلى عدده
  const booked = await Promise.all(
    upcoming.map(({ next }) =>
      manages && next.endsOn >= today
        ? db.interview.count({
            where: {
              status: { in: [...OPEN_INTERVIEW] },
              scheduledAt: { gte: new Date(Math.max(now.getTime(), zonedLocalToUtc(`${next.startsOn}T00:00`)!.getTime())), lte: endOfZonedDay(next.endsOn)! },
              application: { status: "ACTIVE", AND: [applicationScope(user), applicationScope({ companyId: viewed })] },
            },
          })
        : 0,
    ),
  );
  // اليوم نص بلا وقت، فيُنسَّق كما هو دون منطقة زمنية
  const day = (d: string) => format.dateTime(new Date(`${d}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });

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
      {manages ? (
        <Section title={t("companyHours")}>
          <p className="text-sm text-slate-600 dark:text-slate-400">{t("companyHint")}</p>
          <SettingsScope path="/dashboard/availability" tabs={tabs} companies={companies} companyId={companyId} />
          <ScopeBadge companyId={companyId} own={shared.own} />
          <HoursForm key={companyId} scope="company" companyId={companyId} hours={hours(shared.hours)} useCompany={!!companyId && !shared.own} />
        </Section>
      ) : null}
      <Section title={t("holidays")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("holidaysHint")}</p>
        {upcoming.length ? (
          <ul className="space-y-2 text-sm">
            {upcoming.map((h, i) => (
              <li key={h.id} data-holiday className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  <span className="font-medium" dir="auto">{locale === "ar" ? h.nameAr : h.nameEn}</span>
                  <span className="ms-2">{h.next.startsOn === h.next.endsOn ? day(h.next.startsOn) : t("busyRange", { from: day(h.next.startsOn), to: day(h.next.endsOn) })}</span>
                  {h.next.endsOn < today ? <span className="ms-2 text-slate-500">{t("holidayEnded")}</span> : null}
                  {h.yearly ? <span className="ms-2 text-slate-500">{t("everyYear")}</span> : null}
                  {viewed && !h.companyId ? <span className="ms-2 text-slate-500">{t("groupHoliday")}</span> : null}
                  {booked[i] ? <span className="mt-1 block text-amber-800 dark:text-amber-300">{t("bookedOnHoliday", { count: booked[i] })}</span> : null}
                </span>
                {manages && h.companyId === companyId ? (
                  <form action={deleteHolidayAction}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="companyId" value={companyId ?? ""} />
                    <input type="hidden" name="holidayId" value={h.id} />
                    <button type="submit" className={secondaryButtonClass}>{t("remove")}</button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-500">{t("noHolidays")}</p>}
        {manages ? <HolidayForm key={companyId} companyId={companyId} /> : null}
      </Section>
    </div>
  );
}
