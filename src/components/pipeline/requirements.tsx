"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { decideRequirementAction } from "@/actions/pipeline";
import { FormError, inputClass, secondaryButtonClass } from "@/components/ui";

type Decision = "accept" | "reject" | "waive" | "reopen";

/** قرارات فريق التوظيف في بند واحد. طلب البديل والاستثناء يحتاجان سببًا */
export function RequirementActions({ locale, applicationId, requirementId, version, isCheck, decisions }: { locale: string; applicationId: string; requirementId: string; version: string; isCheck: boolean; decisions: Decision[] }) {
  const t = useTranslations("Pipeline");
  const [state, dispatch, pending] = useActionState(decideRequirementAction, undefined);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => dispatch(formData));
  };
  const form = (decision: Decision) => {
    const label = t(isCheck && decision === "accept" ? "requirementAction.done" : `requirementAction.${decision}`);
    const withReason = decision === "reject" || decision === "waive";
    const body = (
      <form action={dispatch} key={decision} onSubmit={onSubmit} className={withReason ? "mt-2 space-y-2" : undefined}>
        {Object.entries({ locale, applicationId, requirementId, version, decision }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        {withReason ? (
          <label className="block space-y-1 text-sm">
            <span>{t(`requirementReason.${decision}`)}</span>
            <textarea name="reason" required minLength={3} maxLength={500} rows={2} className={inputClass} />
          </label>
        ) : null}
        <button type="submit" disabled={pending} className={secondaryButtonClass}>{withReason ? t("requirementConfirm") : label}</button>
      </form>
    );
    return withReason ? (
      <details key={decision} className="rounded-md border border-slate-200 px-3 py-1.5 text-sm dark:border-slate-700">
        <summary className="cursor-pointer">{label}</summary>
        {body}
      </details>
    ) : body;
  };
  return (
    <div className="space-y-2">
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <div className="flex flex-wrap items-start gap-2">{decisions.map(form)}</div>
    </div>
  );
}
