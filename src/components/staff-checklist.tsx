"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/components/ui";
import { matchesText } from "@/lib/search-words";
import { useReady } from "@/components/use-ready";

/** ما دونه يُقرأ دفعة واحدة، فلا يحتاج بحثًا */
const SEARCH_FROM = 8;

/** اختيار موظفين من قائمة قد تطول. من اختير يبقى ظاهرًا مهما كُتب في البحث */
export function StaffChecklist({ name, label, staff, selected = [] }: { name: string; label: string; staff: { id: string; name: string }[]; selected?: string[] }) {
  const t = useTranslations("Pipeline");
  const ready = useReady();
  const [q, setQ] = useState("");
  // الخانات تبقى غير متحكم بها حتى يعيدها reset مع النموذج. :checked تُظهر المختار
  return (
    <fieldset className="space-y-2 text-sm">
      <legend className="font-medium">{label}</legend>
      {staff.length > SEARCH_FROM ? (
        <input
          type="search"
          value={q}
          disabled={!ready}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          placeholder={t("staffSearch")}
          aria-label={t("staffSearch")}
          className={`${inputClass} max-w-sm`}
        />
      ) : null}
      <div className="flex max-h-56 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
        {staff.map((s) => (
          <label key={s.id} className={`items-center gap-2 ${matchesText(s.name, q) ? "flex" : "hidden has-checked:flex"}`}>
            <input type="checkbox" name={name} value={s.id} defaultChecked={selected.includes(s.id)} />
            <span dir="auto">{s.name}</span>
          </label>
        ))}
        {staff.some((s) => matchesText(s.name, q)) ? null : <p className="text-slate-500">{t("staffNone")}</p>}
      </div>
    </fieldset>
  );
}
