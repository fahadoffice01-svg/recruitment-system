"use client";

import { startTransition, useActionState, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { bookSlotAction, changeSlotAction } from "@/actions/candidate";
import { FormError, buttonClass, inputClass } from "@/components/ui";
import { useReady } from "@/components/use-ready";

/** اختيار يوم ثم وقت من المواعيد المتاحة. يعرض الأوقات فقط، دون أسماء أو أسباب انشغال */
export function SlotPicker({ locale, id, mode, slots }: { locale: string; id: string; mode: "book" | "change"; slots: string[] }) {
  const t = useTranslations("Account");
  const format = useFormatter();
  const [state, dispatch, pending] = useActionState(mode === "book" ? bookSlotAction : changeSlotAction, undefined);
  const dayOf = (iso: string) => format.dateTime(new Date(iso), { weekday: "long", day: "numeric", month: "long" });
  const days = [...new Set(slots.map(dayOf))];
  const ready = useReady();
  const [picked, setPicked] = useState(days[0]);
  const day = days.includes(picked) ? picked : days[0];
  return (
    <form
      action={dispatch}
      data-slots={mode}
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={id} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {slots.length === 0 ? (
        <p>{t("noSlots")}</p>
      ) : (
        <>
          <label className="block space-y-1">
            <span className="font-medium">{t("slotDay")}</span>
            <select value={day} disabled={!ready} onChange={(e) => setPicked(e.target.value)} className={`${inputClass} sm:!w-72`}>
              {days.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <fieldset key={day} className="flex flex-wrap gap-2">
            <legend className="mb-1 font-medium">{t("slotTime")}</legend>
            {slots.filter((s) => dayOf(s) === day).map((s) => (
              <label key={s} className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 has-checked:border-slate-900 has-checked:bg-slate-900 has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:has-checked:bg-slate-100 dark:has-checked:text-slate-900">
                <input type="radio" name="start" value={s} required className="sr-only" />
                {format.dateTime(new Date(s), { timeStyle: "short" })}
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={pending} className={buttonClass}>{t(mode === "book" ? "bookSlot" : "changeSlot")}</button>
        </>
      )}
    </form>
  );
}
