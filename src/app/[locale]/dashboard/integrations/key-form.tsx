"use client";

import { startTransition, useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { createApiKeyAction, type ApiKeyState } from "@/actions/api-keys";
import { Field, FormError, buttonClass, secondaryButtonClass } from "@/components/ui";
import { Select } from "@/components/ui-extra";
import { API_SCOPES, KEY_DAYS, normalizeScopes, scopeKey, type ApiScope } from "@/lib/api-scopes";

export function ApiKeyForm({ companies, sso }: { companies: { id: string; name: string }[]; sso: boolean }) {
  const t = useTranslations("Integrations");
  const locale = useLocale();
  const [scopes, setScopes] = useState<ApiScope[]>([]);
  const [{ result, added }, dispatch, pending] = useActionState(
    async (prev: { result: ApiKeyState; added: number }, formData: FormData) => {
      const result = await createApiKeyAction(undefined, formData);
      if (result?.key) setScopes([]);
      return { result, added: prev.added + (result?.key ? 1 : 0) };
    },
    { result: undefined, added: 0 },
  );
  const active = normalizeScopes(scopes);

  return (
    <div className="space-y-6">
      {result?.key ? <SecretOnce key={result.key} value={result.key} message={t("copyNow")} /> : null}
      <form
        action={dispatch}
        key={added}
        className="space-y-4"
        onSubmit={(e) => {
          // خاصية action تفرغ الحقول بعد كل محاولة، ولو رُفض الحفظ
          e.preventDefault();
          const formData = new FormData(e.currentTarget);
          startTransition(() => dispatch(formData));
        }}
      >
        <input type="hidden" name="locale" value={locale} />
        <FormError message={result?.error ? t(`errors.${result.error}`) : undefined} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("name")} name="name" hint={t("nameHint")} required minLength={2} maxLength={100} />
          <Select label={t("expiry")} name="days" defaultValue="180">
            {KEY_DAYS.map((days) => <option key={days} value={days}>{t("days", { count: days })}</option>)}
          </Select>
          {companies.length > 1 ? (
            <Select label={t("company")} name="companyId" defaultValue="">
              <option value="">{t("allCompanies")}</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          ) : null}
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t("chooseScopes")}</legend>
          {API_SCOPES.filter((s) => sso || s !== "staff.sync").map((s) => {
            const required = normalizeScopes(scopes.filter((c) => c !== s)).includes(s);
            return (
              <label key={s} className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  name="scopes"
                  value={s}
                  className="mt-1"
                  checked={active.includes(s)}
                  disabled={required}
                  onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((c) => c !== s))}
                />
                <span>
                  <span className="font-medium">{t(`scopes.${scopeKey(s)}.title`)}</span>
                  <span className="block text-slate-600 dark:text-slate-400">{t(`scopes.${scopeKey(s)}.hint`)}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
        <button type="submit" disabled={pending || !active.length} className={buttonClass}>{t("create")}</button>
      </form>
    </div>
  );
}

/** مفتاح أو سر يظهر هنا مرة واحدة، ولا يمكن استرجاعه بعدها */
export function SecretOnce({ value, message }: { value: string; message: string }) {
  const t = useTranslations("Integrations");
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="space-y-3 rounded-md bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <p className="font-medium">{message}</p>
      <div className="flex flex-wrap items-center gap-3">
        <code data-api-key dir="ltr" className="select-all break-all">{value}</code>
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={async () => {
            // النسخ متاح مع https أو localhost فقط، والنص قابل للتحديد دائمًا
            await navigator.clipboard?.writeText(value).then(() => setCopied(true), () => {});
          }}
        >
          {t(copied ? "copied" : "copy")}
        </button>
      </div>
    </div>
  );
}
