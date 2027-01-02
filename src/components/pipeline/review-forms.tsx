"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { PipelineState } from "@/actions/pipeline";
import { decideReviewAction, requestReviewAction } from "@/actions/reviews";
import { FormError, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";

function useReviewForm(action: (prev: PipelineState, formData: FormData) => Promise<PipelineState>) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => dispatch(formData));
  };
  return { dispatch, state, onSubmit, pending };
}

export function RequestReviewForm({ locale, applicationId, again }: { locale: string; applicationId: string; again: boolean }) {
  const t = useTranslations("Pipeline");
  const { dispatch, state, onSubmit, pending } = useReviewForm(requestReviewAction);
  return (
    <form action={dispatch} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="applicationId" value={applicationId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t(again ? "reviewAgain" : "reviewSend")}</button>
    </form>
  );
}

export function DecideReviewForm({ locale, reviewId }: { locale: string; reviewId: string }) {
  const t = useTranslations("Pipeline");
  const { dispatch, state, onSubmit, pending } = useReviewForm(decideReviewAction);
  return (
    <form action={dispatch} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <textarea name="comment" maxLength={1000} rows={2} aria-label={t("reviewComment")} placeholder={t("reviewComment")} className={inputClass} />
      <div className="flex flex-wrap gap-3">
        <button type="submit" name="decision" value="accept" disabled={pending} className={buttonClass}>{t("reviewAccept")}</button>
        <button type="submit" name="decision" value="decline" disabled={pending} className={secondaryButtonClass}>{t("reviewDecline")}</button>
      </div>
    </form>
  );
}
