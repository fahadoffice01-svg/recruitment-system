"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useReady } from "@/components/use-ready";
import { inputClass } from "@/components/ui";

export type PoolChoice = { target: string; name: string; text: string };

/** موافقة بنك المواهب: غير محددة مسبقًا، ويُرسل النص المعروض نفسه ليُسجل كما رآه المتقدم */
export function PoolField({ options, required }: { options: PoolChoice[]; required?: boolean }) {
  const t = useTranslations("TalentPool");
  const [target, setTarget] = useState(options[0].target);
  const ready = useReady();
  const [agreed, setAgreed] = useState(false);
  const option = options.find((o) => o.target === target) ?? options[0];
  return (
    <div className="space-y-3 text-sm">
      {options.length === 1 || !ready ? <input type="hidden" name="poolTarget" value={option.target} /> : null}
      {options.length > 1 ? (
        <label className="block space-y-1.5">
          <span className="font-medium">{t("scope")}</span>
          <select
            name="poolTarget"
            value={option.target}
            disabled={!ready}
            // نص آخر يحتاج موافقة أخرى
            onChange={(e) => {
              setTarget(e.target.value);
              setAgreed(false);
            }}
            className={inputClass}
          >
            {options.map((o) => <option key={o.target} value={o.target}>{o.name}</option>)}
          </select>
        </label>
      ) : null}
      <input type="hidden" name="poolText" value={option.text} />
      <label className="flex items-start gap-2">
        <input type="checkbox" name="pool" required={required} checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
        <span>{option.text}</span>
      </label>
    </div>
  );
}
