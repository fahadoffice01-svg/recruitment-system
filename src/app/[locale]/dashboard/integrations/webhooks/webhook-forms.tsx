"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { pingWebhookAction, rotateWebhookSecretAction, saveWebhookAction, type WebhookState } from "@/actions/webhooks";
import { ConfirmButton } from "@/components/confirm-button";
import { Field, FormError, buttonClass, secondaryButtonClass } from "@/components/ui";
import { Select } from "@/components/ui-extra";
import { WEBHOOK_EVENTS, eventKey } from "@/lib/webhook-events";
import { SecretOnce } from "../key-form";

type Endpoint = { id: string; name: string; url: string; events: string[]; companyId: string | null };

const submit = (dispatch: (data: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  // خاصية action تفرغ الحقول بعد كل محاولة، ولو رُفض الحفظ
  e.preventDefault();
  const formData = new FormData(e.currentTarget);
  startTransition(() => dispatch(formData));
};

export function WebhookForm({ companies, endpoint }: { companies: { id: string; name: string }[]; endpoint?: Endpoint }) {
  const t = useTranslations("Webhooks");
  const locale = useLocale();
  const [{ result, added }, dispatch, pending] = useActionState(
    async (prev: { result: WebhookState; added: number }, formData: FormData) => {
      const result = await saveWebhookAction(undefined, formData);
      return { result, added: prev.added + (result?.secret ? 1 : 0) };
    },
    { result: undefined, added: 0 },
  );

  return (
    <div className="space-y-6">
      {result?.secret ? <SecretOnce key={result.secret} value={result.secret} message={t("copySecret")} /> : null}
      <form action={dispatch} key={added} className="space-y-4" onSubmit={submit(dispatch)}>
        <input type="hidden" name="locale" value={locale} />
        {endpoint ? <input type="hidden" name="endpointId" value={endpoint.id} /> : null}
        <FormError message={result?.error ? t(`errors.${result.error}`) : undefined} />
        {endpoint && result?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("name")} name="name" hint={t("nameHint")} required minLength={2} maxLength={100} defaultValue={endpoint?.name} />
          {companies.length > 1 ? (
            <Select label={t("company")} name="companyId" defaultValue={endpoint?.companyId ?? ""}>
              <option value="">{t("allCompanies")}</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          ) : (
            <input type="hidden" name="companyId" value={endpoint?.companyId ?? ""} />
          )}
        </div>
        <Field label={t("url")} name="url" type="url" hint={t("urlHint")} required maxLength={500} dir="ltr" placeholder="https://" defaultValue={endpoint?.url} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("chooseEvents")}</legend>
          {WEBHOOK_EVENTS.map((event) => (
            <label key={event} className="flex items-center gap-3 text-sm">
              <input type="checkbox" name="events" value={event} defaultChecked={endpoint?.events.includes(event)} />
              <span>{t(`events.${eventKey(event)}`)} <code dir="ltr" className="text-xs text-slate-500">{event}</code></span>
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={pending} className={buttonClass}>{t(endpoint ? "save" : "create")}</button>
      </form>
    </div>
  );
}

/** إجراءان يعودان بنتيجة تُعرض هنا: التجربة، والسر الجديد */
export function WebhookTools({ endpointId }: { endpointId: string }) {
  const t = useTranslations("Webhooks");
  const locale = useLocale();
  const [ping, sendPing, pinging] = useActionState(pingWebhookAction, undefined);
  const [rotated, rotate, rotating] = useActionState(rotateWebhookSecretAction, undefined);
  const fields = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="endpointId" value={endpointId} />
    </>
  );
  const error = ping?.error ?? rotated?.error;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <form action={sendPing} onSubmit={submit(sendPing)}>
          {fields}
          <button type="submit" disabled={pinging} className={secondaryButtonClass}>{t("ping")}</button>
        </form>
        <form action={rotate} onSubmit={submit(rotate)}>
          {fields}
          <fieldset disabled={rotating}><ConfirmButton message={t("rotateConfirm")}>{t("rotate")}</ConfirmButton></fieldset>
        </form>
      </div>
      <FormError message={error ? t(`errors.${error}`) : undefined} />
      {ping?.ping ? (
        <p role="status" className={`text-sm ${ping.ping.error ? "text-red-700 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
          {ping.ping.error ? t("pingFailed", { reason: t(`reasons.${ping.ping.error}`, { status: ping.ping.status ?? "" }) }) : t("pingOk", { status: ping.ping.status ?? "" })}
        </p>
      ) : null}
      {rotated?.secret ? <SecretOnce key={rotated.secret} value={rotated.secret} message={t("copyRotated")} /> : null}
    </div>
  );
}
