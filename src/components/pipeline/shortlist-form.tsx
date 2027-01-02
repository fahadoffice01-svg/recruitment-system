"use client";

import { startTransition, useActionState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { shortlistAction } from "@/actions/shortlist";
import { FormError, buttonClass } from "@/components/ui";

/** يؤكد الأخصائي القائمة المقترحة بعد إلغاء من لا يريده. لا يُنقل أحد قبل التأكيد */
export function ShortlistForm({ locale, jobId, empty, effect, children }: { locale: string; jobId: string; empty: boolean; effect: string; children: ReactNode }) {
  const t = useTranslations("Pipeline");
  const [state, action, pending] = useActionState(shortlistAction, undefined);
  return (
    <form
      action={action}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="jobId" value={jobId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.moved != null ? (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950 dark:text-green-300">
          {t("shortlistDone", { moved: state.moved, sent: state.sent ?? 0 })}
          {state.skipped ? ` ${t("shortlistSkipped", { count: state.skipped })}` : ""}
        </p>
      ) : null}
      {children}
      {empty ? null : (
        <div className="space-y-2">
          <p className="text-sm text-slate-600 dark:text-slate-400">{effect}</p>
          <button type="submit" disabled={pending} className={buttonClass}>{t("shortlistConfirm")}</button>
        </div>
      )}
    </form>
  );
}
