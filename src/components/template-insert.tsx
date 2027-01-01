"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass, secondaryButtonClass } from "@/components/ui";

export type InsertableTemplate = { id: string; name: string; body: string };

/**
 * إدراج قالب في خانة message من النموذج نفسه ليُراجع قبل الإرسال. يحل محل قالب أُدرج قبله، ولا يمحو ما كتبه المستخدم بنفسه.
 * track يرسل القالب المدرج ونصه، فيعرف الخادم هل عُدّل
 */
export function TemplateInsert({ templates, track = false }: { templates: InsertableTemplate[]; track?: boolean }) {
  const t = useTranslations("Messages");
  const [choice, setChoice] = useState("");
  const [inserted, setInserted] = useState<InsertableTemplate | null>(null);
  const last = useRef("");
  if (!templates.length) return null;
  const insert = (form: HTMLFormElement | null) => {
    const chosen = templates.find((x) => x.id === choice);
    const box = form?.elements.namedItem("message");
    if (!chosen || !(box instanceof HTMLTextAreaElement)) return;
    const written = box.value.trim();
    const keep = written && written !== last.current.trim();
    box.value = keep ? `${box.value.trimEnd()}\n\n${chosen.body}` : chosen.body;
    last.current = box.value;
    setInserted(keep ? null : chosen);
    box.focus();
  };
  return (
    <div className="flex max-w-full gap-2">
      {track ? (
        <>
          <input type="hidden" name="messageTemplateId" value={inserted?.id ?? ""} />
          <input type="hidden" name="messageTemplateText" value={inserted?.body ?? ""} />
        </>
      ) : null}
      <select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label={t("template")} className={`${inputClass} !w-auto min-w-0`}>
        <option value="">{t("template")}</option>
        {templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <button type="button" disabled={!choice} onClick={(e) => insert(e.currentTarget.form)} className={`${secondaryButtonClass} shrink-0 disabled:opacity-60`}>{t("insertTemplate")}</button>
    </div>
  );
}
