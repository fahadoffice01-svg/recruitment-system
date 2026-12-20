"use client";

import { startTransition, useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { confirmInterviewAction, requestRescheduleAction } from "@/actions/candidate";
import { FormError, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";

/** تأكيد موعد المقابلة أو طلب تغييره مع ذكر السبب */
export function InterviewActions({ locale, interviewId, confirmed }: { locale: string; interviewId: string; confirmed: boolean }) {
  const t = useTranslations("Account");
  const [open, setOpen] = useState(false);
  const [state, dispatch, pending] = useActionState(requestRescheduleAction, undefined);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {confirmed ? null : (
          <form action={confirmInterviewAction}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="interviewId" value={interviewId} />
            <button type="submit" className={buttonClass}>{t("confirmInterview")}</button>
          </form>
        )}
        <a href={`/api/interviews/${interviewId}/ics`} className={secondaryButtonClass}>{t("addToCalendar")}</a>
        <button type="button" onClick={() => setOpen((v) => !v)} className={secondaryButtonClass} aria-expanded={open}>
          {t("requestReschedule")}
        </button>
      </div>
      {open && !state?.ok ? (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            const formData = new FormData(event.currentTarget);
            startTransition(() => dispatch(formData));
          }}
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="interviewId" value={interviewId} />
          <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
          <textarea name="note" required minLength={3} maxLength={500} rows={2} className={inputClass} placeholder={t("reschedulePlaceholder")} aria-label={t("reschedulePlaceholder")} />
          <button type="submit" disabled={pending} className={buttonClass}>{t("sendRequest")}</button>
        </form>
      ) : null}
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("rescheduleSent")}</p> : null}
    </div>
  );
}
