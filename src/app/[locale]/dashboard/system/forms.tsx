"use client";

import { startTransition, useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { testMailAction, undeliveredAction } from "@/actions/system";
import { FormError, buttonClass, secondaryButtonClass } from "@/components/ui";
import { useReady } from "@/components/use-ready";

const good = "text-sm text-green-700 dark:text-green-400";

export function TestMailForm() {
  const t = useTranslations("System");
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState(testMailAction, undefined);
  return (
    <form action={dispatch} data-test-mail className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : state?.reason ? t(`reasons.${state.reason}`) : undefined} />
      {state?.ok ? <p role="status" className={good}>{t("tested")}</p> : null}
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("test")}</button>
    </form>
  );
}

export type Undelivered = { id: string; event: string; name: string; email: string | null; when: string; reason: string };

/** نموذج واحد للقائمة، فتبقى نتيجة الزر ظاهرة بعد اختفاء الرسالة منها */
export function UndeliveredForm({ rows, total, seen }: { rows: Undelivered[]; total: number; seen: string }) {
  const t = useTranslations("System");
  const locale = useLocale();
  const ready = useReady();
  const [state, dispatch, pending] = useActionState(undeliveredAction, undefined);
  return (
    <form
      action={dispatch}
      data-undelivered
      className="space-y-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        if (data.get("do") === "dismiss" && !window.confirm(t("dismissAllConfirm", { count: total }))) return;
        startTransition(() => dispatch(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="seen" value={seen} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className={good}>{t(state.ok === "resent" ? "resent" : "dismissed", { count: state.count ?? 0 })}</p> : null}
      {rows.length ? (
        <>
          <div className="flex flex-wrap gap-3">
            <button type="submit" name="do" value="resend" disabled={!ready || pending} className={buttonClass}>{t("resendAll", { count: total })}</button>
            <button type="submit" name="do" value="dismiss" disabled={!ready || pending} className={secondaryButtonClass}>{t("dismissAll")}</button>
          </div>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {rows.map((r) => (
              <li key={r.id} data-failure={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">{r.event}</p>
                  <p className="text-slate-600 dark:text-slate-400"><bdi>{r.name}</bdi>{r.email ? <> · <bdi>{r.email}</bdi></> : null}</p>
                  <p className="text-xs text-slate-500">{r.when} · {r.reason}</p>
                </div>
                <div className="flex gap-2">
                  <button type="submit" name="do" value={`resend:${r.id}`} disabled={!ready || pending} className={secondaryButtonClass}>{t("resend")}</button>
                  <button type="submit" name="do" value={`dismiss:${r.id}`} disabled={!ready || pending} className={secondaryButtonClass}>{t("dismiss")}</button>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>{t("allDelivered")}</p>
      )}
    </form>
  );
}
