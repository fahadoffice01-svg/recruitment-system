"use client";

import { startTransition, useActionState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { decideSuggestionsAction } from "@/actions/custom-rules";
import { FormError, buttonClass, secondaryButtonClass } from "@/components/ui";

/** قرار في اقتراح أو مجموعة اقتراحات. لا يُنفذ شيء قبل الضغط */
export function SuggestionsForm({ locale, empty, children }: { locale: string; empty: boolean; children: ReactNode }) {
  const t = useTranslations("Automation");
  const [state, action, pending] = useActionState(decideSuggestionsAction, undefined);
  return (
    <form
      action={action}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
        startTransition(() => action(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.done != null || state?.dismissed != null ? (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950 dark:text-green-300">
          {state.dismissed != null ? t("custom.dismissedCount", { count: state.dismissed }) : t("custom.doneCount", { count: state.done ?? 0 })}
          {state.skipped ? ` ${t("custom.skippedCount", { count: state.skipped })}` : ""}
        </p>
      ) : null}
      {children}
      {empty ? null : (
        <div className="flex flex-wrap gap-3">
          <button type="submit" name="decision" value="execute" disabled={pending} className={buttonClass}>{t("custom.execute")}</button>
          <button type="submit" name="decision" value="dismiss" disabled={pending} className={secondaryButtonClass}>{t("custom.dismiss")}</button>
        </div>
      )}
    </form>
  );
}
