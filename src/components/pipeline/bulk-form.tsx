"use client";

import { startTransition, useActionState, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { bulkAction } from "@/actions/bulk";
import { TemplateInsert, type InsertableTemplate } from "@/components/template-insert";
import { MESSAGE_MAX, MESSAGE_VARS } from "@/lib/message-rules";
import { FormError, buttonClass, inputClass } from "@/components/ui";
import { useReady } from "@/components/use-ready";

type Props = {
  locale: string;
  reasons: readonly string[];
  /** مراحل الوظيفة المختارة في الفلتر؛ فارغة إن لم تُختر وظيفة */
  stages: { id: string; name: string }[];
  messageTemplates: InsertableTemplate[];
  /** لا نتائج: نُخفي الشريط ونُبقي نتيجة آخر إجراء */
  empty: boolean;
  children: ReactNode;
};

/** شريط الإجراءات الجماعية حول جدول المرشحين، ومربعات الاختيار داخل الجدول باسم ids */
export function BulkForm({ locale, reasons, stages, messageTemplates, empty, children }: Props) {
  const t = useTranslations("Pipeline");
  const [state, dispatch, pending] = useActionState(bulkAction, undefined);
  const [selected, setSelected] = useState(0);
  const ready = useReady();
  const [operation, setOperation] = useState("move");

  const boxes = (form: HTMLFormElement) => [...form.querySelectorAll<HTMLInputElement>("input[name=ids]")];

  function onChange(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const target = event.target as HTMLInputElement;
    if (target.dataset.selectAll !== undefined) for (const b of boxes(form)) b.checked = target.checked;
    const all = boxes(form);
    const count = all.filter((b) => b.checked).length;
    const master = form.querySelector<HTMLInputElement>("input[data-select-all]");
    if (master) {
      master.checked = count === all.length;
      master.indeterminate = count > 0 && count < all.length;
    }
    setSelected(count);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (operation === "reject" && !window.confirm(t("bulkRejectConfirm", { count: selected }))) return;
    if (operation === "message" && !window.confirm(t("bulkMessageConfirm", { count: selected }))) return;
    const data = new FormData(form);
    for (const box of form.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) {
      box.checked = false;
      box.indeterminate = false;
    }
    setSelected(0);
    startTransition(() => dispatch(data));
  }

  return (
    <form action={dispatch} onChange={onChange} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      {empty ? null : (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800" data-bulk-bar>
        <span className="min-w-24 text-slate-600 dark:text-slate-400" aria-live="polite">{t("bulkSelected", { count: selected })}</span>
        <select name="operation" value={operation} disabled={!ready} onChange={(e) => setOperation(e.target.value)} aria-label={t("bulkOperation")} className={`${inputClass} !w-auto`}>
          <option value="move">{t("bulkMove")}</option>
          <option value="review">{t("bulkReview")}</option>
          <option value="message">{t("bulkMessage")}</option>
          <option value="tag">{t("bulkTag")}</option>
          <option value="reject">{t("bulkReject")}</option>
        </select>
        {operation === "move" ? (
          stages.length ? (
            <select name="stageId" required defaultValue="" aria-label={t("colStage")} className={`${inputClass} !w-auto`}>
              <option value="" disabled>{t("choose")}</option>
              {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          ) : (
            <span className="text-slate-500">{t("bulkPickJob")}</span>
          )
        ) : null}
        {operation === "tag" ? (
          <input name="tag" required maxLength={40} placeholder={t("tagPlaceholder")} aria-label={t("tagPlaceholder")} className={`${inputClass} !w-40`} />
        ) : null}
        {operation === "message" ? (
          <>
            <TemplateInsert templates={messageTemplates} track />
            <textarea name="message" required maxLength={MESSAGE_MAX} rows={5} placeholder={t("bulkMessageText")} aria-label={t("bulkMessageText")} className={`${inputClass} basis-full [unicode-bidi:plaintext]`} />
            <p className="basis-full text-xs text-slate-500">{t("bulkMessageHint", { vars: MESSAGE_VARS.map((v) => `{{${v}}}`).join(" ") })}{messageTemplates.length ? ` ${t("bulkMessageLanguage")}` : ""}</p>
          </>
        ) : null}
        {operation === "reject" ? (
          <select name="reason" required defaultValue="" aria-label={t("rejectReason")} className={`${inputClass} !w-auto`}>
            <option value="" disabled>{t("choose")}</option>
            {reasons.map((r) => <option key={r} value={r}>{t(`reasons.${r}`)}</option>)}
          </select>
        ) : null}
        <button type="submit" disabled={pending || selected === 0 || (operation === "move" && stages.length === 0)} className={buttonClass}>
          {t("bulkApply")}
        </button>
      </div>
      )}
      {state?.done !== undefined ? (
        <p role="status" className="text-sm text-green-700 dark:text-green-400">
          {t("bulkDone", { count: state.done })}
          {state.skipped ? ` ${t("bulkSkipped", { count: state.skipped })}` : ""}
        </p>
      ) : null}
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {children}
    </form>
  );
}
