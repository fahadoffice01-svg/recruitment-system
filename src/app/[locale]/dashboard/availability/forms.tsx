"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addBusyAction, addHolidayAction, saveHoursAction } from "@/actions/availability";
import { FormError, buttonClass, inputClass } from "@/components/ui";
import { useReady } from "@/components/use-ready";

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export type DayHours = { weekday: number; start: string; end: string };

function Saved({ show }: { show?: boolean }) {
  const t = useTranslations("Availability");
  return show ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null;
}

/** أيام العمل وساعاتها. scope=company يحدد الافتراضي للمجموعة، أو لشركة تستطيع أن ترثه */
export function HoursForm({ scope, companyId, hours, useCompany = false }: { scope: "mine" | "company"; companyId?: string | null; hours: DayHours[]; useCompany?: boolean }) {
  const t = useTranslations("Availability");
  const locale = useLocale();
  const ready = useReady();
  const [state, dispatch, pending] = useActionState(saveHoursAction, undefined);
  return (
    <form
      action={dispatch}
      data-hours={scope}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="scope" value={scope} />
      <input type="hidden" name="companyId" value={companyId ?? ""} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <Saved show={state?.ok} />
      <HoursFields key={JSON.stringify([hours, useCompany])} hours={hours} inherits={scope === "mine" ? t("useCompany") : companyId ? t("useGroup") : null} useCompany={useCompany} />
      <button type="submit" disabled={!ready || pending} className={buttonClass}>{t("save")}</button>
    </form>
  );
}

/** inherits: نص خيار الوراثة، وفارغ لأوقات المجموعة فهي لا ترث */
function HoursFields({ hours, inherits, useCompany }: { hours: DayHours[]; inherits: string | null; useCompany: boolean }) {
  const t = useTranslations("Availability");
  const ready = useReady();
  const [shared, setShared] = useState(useCompany);
  return (
    <>
      {inherits ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="useCompany" checked={shared} disabled={!ready} onChange={(e) => setShared(e.target.checked)} />
          {inherits}
        </label>
      ) : null}
      {shared ? null : (
        <ul className="space-y-2 text-sm">
          {DAYS.map((d) => {
            const day = hours.find((h) => h.weekday === d);
            return (
              <li key={d} className="flex flex-wrap items-center gap-3">
                <label className="flex w-28 items-center gap-2">
                  <input type="checkbox" name={`day_${d}`} defaultChecked={!!day} />
                  {t(`days.${d}`)}
                </label>
                <input type="time" name={`start_${d}`} defaultValue={day?.start ?? "09:00"} aria-label={t("startOf", { day: t(`days.${d}`) })} className={`${inputClass} !w-32`} />
                <span>{t("to")}</span>
                <input type="time" name={`end_${d}`} defaultValue={day?.end ?? "17:00"} aria-label={t("endOf", { day: t(`days.${d}`) })} className={`${inputClass} !w-32`} />
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function BusyForm({ timeZone }: { timeZone: string }) {
  const t = useTranslations("Availability");
  const locale = useLocale();
  const ref = useRef<HTMLFormElement>(null);
  const [state, dispatch, pending] = useActionState(addBusyAction, undefined);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form
      action={dispatch}
      ref={ref}
      data-busy-form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <Saved show={state?.ok} />
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <label className="space-y-1">
          <span className="font-medium">{t("busyFrom", { tz: timeZone })}</span>
          <input type="datetime-local" name="startsAt" required className={inputClass} dir="ltr" />
        </label>
        <label className="space-y-1">
          <span className="font-medium">{t("busyTo")}</span>
          <input type="datetime-local" name="endsAt" required className={inputClass} dir="ltr" />
        </label>
        <label className="space-y-1">
          <span className="font-medium">{t("busyNote")}</span>
          <input name="note" maxLength={200} className={inputClass} />
        </label>
      </div>
      <button type="submit" disabled={pending} className={buttonClass}>{t("addBusy")}</button>
    </form>
  );
}

export function HolidayForm({ companyId }: { companyId: string | null }) {
  const t = useTranslations("Availability");
  const locale = useLocale();
  const ref = useRef<HTMLFormElement>(null);
  const [state, dispatch, pending] = useActionState(addHolidayAction, undefined);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form
      action={dispatch}
      ref={ref}
      data-holiday-form
      className="space-y-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="companyId" value={companyId ?? ""} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <Saved show={state?.ok} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="font-medium">{t("holidayAr")}</span>
          <input name="nameAr" required minLength={2} maxLength={100} dir="rtl" className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="font-medium">{t("holidayEn")}</span>
          <input name="nameEn" required minLength={2} maxLength={100} dir="ltr" className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="font-medium">{t("holidayFrom")}</span>
          <input type="date" name="startsOn" required className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="font-medium">{t("holidayTo")}</span>
          <input type="date" name="endsOn" className={inputClass} />
        </label>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="yearly" />
        {t("holidayYearly")}
      </label>
      <button type="submit" disabled={pending} className={buttonClass}>{t("addHoliday")}</button>
    </form>
  );
}
