"use client";

import { useId, useState, type ComponentProps } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass, secondaryButtonClass } from "@/components/ui";
import { CITIES, MAX_OTHER_CITIES, cityName } from "@/lib/cities";

/** تُقترح المدن بلغة الصفحة، ويُعثر عليها باسمها في اللغة الأخرى */
function Suggestions({ id, locale }: { id: string; locale: string }) {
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
      <Suggestions id={id} locale={locale} />
    </>
  );
}

/** مدن أخرى للوظيفة نفسها، تُضاف واحدة واحدة */
export function OtherCitiesField({ defaultValue }: { defaultValue: string[] }) {
  const id = useId();
  const locale = useLocale();
  const t = useTranslations("Jobs");
  const [rows, setRows] = useState(() => defaultValue.map((value, key) => ({ key, value })));
  const add = () => setRows([...rows, { key: (rows.at(-1)?.key ?? -1) + 1, value: "" }]);
  return (
    <div role="group" aria-labelledby={`${id}-label`} data-other-cities className="space-y-2 sm:col-span-2">
      <p id={`${id}-label`} className="text-sm font-medium">{t("otherLocations")}</p>
      <p className="text-xs text-slate-500">{t("otherLocationsHint")}</p>
      {rows.map((row, i) => (
        <div key={row.key} className="flex gap-2">
          <input name="otherLocations" defaultValue={cityName(row.value, locale)} aria-label={t("otherLocation", { n: i + 1 })} list={id} minLength={2} maxLength={100} autoComplete="off" className={inputClass} />
          <button type="button" onClick={() => setRows(rows.filter((r) => r.key !== row.key))} aria-label={t("removeLocation", { n: i + 1 })} className={secondaryButtonClass}>×</button>
        </div>
      ))}
      {rows.length < MAX_OTHER_CITIES ? <button type="button" onClick={add} className={secondaryButtonClass}>{t("addLocation")}</button> : null}
      <Suggestions id={id} locale={locale} />
    </div>
  );
}

/** حقل المدينة في نماذج التصفية */
export function CityFilter({ label, defaultValue }: { label: string; defaultValue: string }) {
  const id = useId();
  const locale = useLocale();
  return (
    <>
      <input name="city" defaultValue={cityName(defaultValue, locale)} placeholder={label} aria-label={label} list={id} maxLength={100} autoComplete="off" className={inputClass} />
      <Suggestions id={id} locale={locale} />
    </>
  );
}
