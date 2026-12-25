"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addBusyAction, saveHoursAction } from "@/actions/availability";
import { FormError, buttonClass, inputClass } from "@/components/ui";

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export type DayHours = { weekday: number; start: string; end: string };

function Saved({ show }: { show?: boolean }) {
  const t = useTranslations("Availability");
  return show ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null;
}

/** أيام العمل وساعاتها. scope=company يحدد الافتراضي لكل من لم يحدد أوقاته */
export function HoursForm({ scope, hours, useCompany = false }: { scope: "mine" | "company"; hours: DayHours[]; useCompany?: boolean }) {
  const t = useTranslations("Availability");
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState(saveHoursAction, undefined);
  const [shared, setShared] = useState(useCompany);
  return (
    <form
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
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <Saved show={state?.ok} />
      {scope === "mine" ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="useCompany" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          {t("useCompany")}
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
      <button type="submit" disabled={pending} className={buttonClass}>{t("save")}</button>
    </form>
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
