"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { RequestState } from "@/actions/data-requests";
import { FormError, buttonClass, secondaryButtonClass } from "@/components/ui";

type Action = (prev: RequestState, formData: FormData) => Promise<RequestState>;

/** نموذج إجراء على طلب بيانات: يبقى المكتوب عند الخطأ، ويُمسح بعد النجاح */
export function RequestForm({ action, request, submit, done, primary, children }: { action: Action; request?: { id: string; version: string }; submit: string; done: string; primary?: boolean; children?: ReactNode }) {
  const t = useTranslations("DataRequests");
  const locale = useLocale();
  const ref = useRef<HTMLFormElement>(null);
  const [state, dispatch, pending] = useActionState(action, undefined);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form
      action={dispatch}
      ref={ref}
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => dispatch(formData));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      {request ? (
        <>
          <input type="hidden" name="requestId" value={request.id} />
          <input type="hidden" name="version" value={request.version} />
        </>
      ) : null}
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{done}</p> : null}
      {children}
      <button type="submit" disabled={pending} className={primary ? buttonClass : secondaryButtonClass}>{submit}</button>
    </form>
  );
}
