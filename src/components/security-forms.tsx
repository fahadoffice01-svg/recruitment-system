"use client";

import { startTransition, useActionState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { changePasswordAction, enableMfaAction, manageMfaAction, startMfaAction, type SecurityState } from "@/actions/security";
import { Field, FormError, buttonClass, secondaryButtonClass } from "@/components/ui";

// تحميل كامل: الجلسة انتهت، فلا تبقى ترويسة من هو داخل
const reload = (path: string) => window.location.assign(path);

type Action = (prev: SecurityState, data: FormData) => Promise<SecurityState>;

/** نموذج يبقي ما كُتب بعد الخطأ */
function useSecurityForm(run: Action) {
  const [state, action, pending] = useActionState(run, undefined);
  const locale = useLocale();
  const t = useTranslations("Auth");
  const form = (children: ReactNode, name: string) => (
    <form
      data-security={name}
      action={action}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => action(data));
      }}
      className="space-y-4"
    >
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {children}
    </form>
  );
  return { state, pending, form };
}

function CurrentPassword() {
  const t = useTranslations("Security");
  return <Field label={t("current")} name="current" type="password" autoComplete="current-password" required maxLength={128} dir="ltr" />;
}

function CodeField({ hint }: { hint?: string }) {
  const t = useTranslations("Security");
  return <Field label={t("code")} name="code" hint={hint} autoComplete="one-time-code" required maxLength={60} dir="ltr" />;
}

export function ChangePasswordForm() {
  const t = useTranslations("Security");
  const tAuth = useTranslations("Auth");
  const { pending, form } = useSecurityForm(changePasswordAction);
  return form(
    <>
      <CurrentPassword />
      <Field label={tAuth("newPassword")} name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} hint={tAuth("passwordHint")} dir="ltr" />
      <Field label={tAuth("confirmPassword")} name="confirm" type="password" autoComplete="new-password" required minLength={10} maxLength={128} dir="ltr" />
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("passwordNote")}</p>
      <button type="submit" disabled={pending} className={buttonClass}>{pending ? tAuth("pending") : tAuth("savePassword")}</button>
    </>,
    "password",
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const t = useTranslations("Security");
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{t("codesTitle")}</p>
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("codesBody")}</p>
      <ul data-codes dir="ltr" className="grid grid-cols-1 gap-2 rounded-lg bg-slate-50 p-4 text-center font-mono text-sm sm:grid-cols-2 dark:bg-slate-900">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
    </div>
  );
}

export function EnableMfa() {
  const t = useTranslations("Security");
  const tAuth = useTranslations("Auth");
  const locale = useLocale();
  const start = useSecurityForm(startMfaAction);
  const enable = useSecurityForm(enableMfaAction);
  const setup = start.state?.setup;

  if (enable.state?.codes) {
    return (
      <div className="space-y-4">
        <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("enabled")}</p>
        <RecoveryCodes codes={enable.state.codes} />
        <button type="button" onClick={() => reload(`/${locale}/login`)} className={buttonClass}>{t("savedCodes")}</button>
      </div>
    );
  }
  if (setup) {
    return (
      <div className="space-y-4">
        <p className="text-sm">{t("scan")}</p>
        <svg viewBox={`0 0 ${setup.size} ${setup.size}`} role="img" aria-label={t("qr")} className="size-52 rounded-lg bg-white" shapeRendering="crispEdges">
          <path d={setup.path} fill="#000" />
        </svg>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {t("manual")} <code data-secret dir="ltr" className="block select-all break-all py-1 font-mono text-slate-900 dark:text-slate-100">{setup.secret.match(/.{1,4}/g)!.join(" ")}</code>
        </p>
        {enable.form(
          <>
            <CodeField />
            <button type="submit" disabled={enable.pending} className={buttonClass}>{enable.pending ? tAuth("pending") : t("enable")}</button>
          </>,
          "enable",
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("mfaIntro")}</p>
      {start.form(
        <>
          <CurrentPassword />
          <button type="submit" disabled={start.pending} className={buttonClass}>{start.pending ? tAuth("pending") : t("start")}</button>
        </>,
        "start",
      )}
    </div>
  );
}

export function ManageMfa({ codesLeft, required }: { codesLeft: number; required: boolean }) {
  const t = useTranslations("Security");
  const { state, pending, form } = useSecurityForm(manageMfaAction);
  return (
    <div className="space-y-4">
      <p className="text-sm">
        <span className="font-medium text-green-700 dark:text-green-400">{t("on")}</span> · {t("codesLeft", { count: codesLeft })}
      </p>
      {state?.codes ? <RecoveryCodes codes={state.codes} /> : null}
      {form(
        <>
          <CurrentPassword />
          <CodeField hint={t("codeHint")} />
          <div className="flex flex-wrap gap-3">
            <button type="submit" name="intent" value="codes" disabled={pending} className={secondaryButtonClass}>{t("newCodes")}</button>
            <button type="submit" name="intent" value="off" disabled={pending} className={secondaryButtonClass}>{t(required ? "move" : "turnOff")}</button>
          </div>
          {required ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("requiredNote")}</p> : null}
        </>,
        "manage",
      )}
    </div>
  );
}
