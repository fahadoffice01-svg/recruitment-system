"use client";

import { useId, type ComponentProps } from "react";
import { useLocale } from "next-intl";
import { Field, inputClass } from "@/components/ui";
import { CITIES, cityName } from "@/lib/cities";

/** تُقترح المدن بلغة الصفحة، ويُعثر عليها باسمها في اللغة الأخرى */
export function CitySuggestions({ id, locale }: { id: string; locale: string }) {
  const ar = locale === "ar";
  return (
    <datalist id={id}>
      {CITIES.map((c) => <option key={c.en} value={ar ? c.ar : c.en} label={ar ? c.en : c.ar} />)}
    </datalist>
  );
}

export function CityField({ defaultValue, ...props }: Omit<ComponentProps<typeof Field>, "defaultValue" | "list"> & { defaultValue: string }) {
  const id = useId();
  const locale = useLocale();
  return (
    <>
      <Field {...props} defaultValue={cityName(defaultValue, locale)} list={id} maxLength={100} autoComplete="off" />
      <CitySuggestions id={id} locale={locale} />
    </>
  );
}

/** حقل المدينة في نماذج التصفية */
export function CityFilter({ label, defaultValue }: { label: string; defaultValue: string }) {
  const id = useId();
  const locale = useLocale();
  return (
    <>
      <input name="city" defaultValue={cityName(defaultValue, locale)} placeholder={label} aria-label={label} list={id} maxLength={100} autoComplete="off" className={inputClass} />
      <CitySuggestions id={id} locale={locale} />
    </>
  );
}
