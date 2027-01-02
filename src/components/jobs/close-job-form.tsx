"use client";

import { startTransition, useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { closeJobAction } from "@/actions/jobs";
import { FormError, secondaryButtonClass } from "@/components/ui";
import { Select, TextArea } from "@/components/ui-extra";
import { useReady } from "@/components/use-ready";

/** إغلاق وظيفة منشورة، أو إلغاء ما لم يُنشر. الإلغاء بسبب مكتوب */
export function CloseJobForm({ jobId, published }: { jobId: string; published: boolean }) {
  const t = useTranslations("Jobs");
  const locale = useLocale();
  const ready = useReady();
  const [state, dispatch, pending] = useActionState(closeJobAction, undefined);
  const [reason, setReason] = useState(published ? "" : "CANCELLED");
  const cancels = reason === "CANCELLED";
  return (
    <details data-close-job>
      <summary className="w-fit cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-300">{t(published ? "close" : "cancelJob")}</summary>
      <form
        action={dispatch}
        className="mt-4 max-w-xl space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => dispatch(data));
        }}
      >
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="jobId" value={jobId} />
        {published ? (
          <Select label={t("closeReason")} name="reason" value={reason} disabled={!ready} onChange={(e) => setReason(e.target.value)} required>
            <option value="">{t("chooseReason")}</option>
            {(["FILLED", "ENOUGH_APPLICANTS", "CANCELLED"] as const).map((r) => <option key={r} value={r}>{t(`closeReasons.${r}`)}</option>)}
          </Select>
        ) : (
          <input type="hidden" name="reason" value="CANCELLED" />
        )}
        <TextArea label={t(cancels ? "cancelNote" : "closeNote")} name="note" rows={3} minLength={cancels ? 3 : undefined} maxLength={1000} required={cancels} />
        <p className="text-xs text-slate-500">{t(cancels ? "cancelHint" : "closeHint")}</p>
        <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
        <button type="submit" disabled={!ready || pending} className={secondaryButtonClass}>{t(published ? "confirmClose" : "confirmCancel")}</button>
      </form>
    </details>
  );
}
