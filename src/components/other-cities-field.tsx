"use client";

import { useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CitySuggestions } from "@/components/city-field";
import { inputClass, secondaryButtonClass } from "@/components/ui";
import { MAX_OTHER_CITIES, cityName } from "@/lib/cities";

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
      <CitySuggestions id={id} locale={locale} />
    </div>
  );
}
