"use client";

import { useActionState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { loginAction, registerAction, requestPasswordResetAction, resetPasswordAction, ssoLoginAction } from "@/actions/auth";
import { Link } from "@/i18n/navigation";
import { ConsentField, noticeLink, type ShownNotice } from "./privacy/consent-field";
import { Field, FormError, buttonClass, secondaryButtonClass } from "./ui";

function useFullRedirect(href: string | undefined) {
  useEffect(() => {
    if (href) window.location.assign(href);
  }, [href]);
}

const SSO_ERRORS = ["ssoNoAccount", "ssoUnverified", "ssoConflict"];

/** دخول فريق العمل بحساب الشركة، تحت نموذج المتقدمين لأنهم أكثر الزوار. تظهر فيه رسالة العودة إن رُفض الدخول */
export function SsoLogin({ required }: { required: boolean }) {
  const t = useTranslations("Auth");
  const locale = useLocale();
  const [state, action, pending] = useActionState(ssoLoginAction, undefined);
  const returned = useSearchParams().get("error");
  const error = state ? state.error : returned ? (SSO_ERRORS.includes(returned) ? returned : "ssoFailed") : undefined;
  useFullRedirect(state?.redirectTo);

  return (
    <div className="mt-8 space-y-4 border-t border-slate-200 pt-8 dark:border-slate-800">
      <FormError message={error ? t(`errors.${error}`) : undefined} />
      <form action={action}>
        <input type="hidden" name="locale" value={locale} />
        <button type="submit" disabled={pending || !!state?.redirectTo} className={`${secondaryButtonClass} w-full`}>
          {pending ? t("pending") : t("ssoButton")}
        </button>
      </form>
      {required ? <p className="text-center text-sm text-slate-600 dark:text-slate-400">{t("ssoRequiredHint")}</p> : null}
    </div>
  );
}

export function LoginForm() {
  const t = useTranslations("Auth");
  const locale = useLocale();
  const [state, action, pending] = useActionState(loginAction, undefined);
  const next = useSearchParams().get("next") ?? "";
  useFullRedirect(state?.redirectTo);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={next} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <Field label={t("email")} name="email" type="email" autoComplete="email" required dir="ltr" />
      <Field label={t("password")} name="password" type="password" autoComplete="current-password" required dir="ltr" />
      <p className="text-end text-sm">
        <Link href="/forgot-password" className="text-slate-600 underline dark:text-slate-400">{t("forgotLink")}</Link>
      </p>
      <button type="submit" disabled={pending || !!state?.redirectTo} className={`${buttonClass} w-full`}>
        {pending ? t("pending") : t("submitLogin")}
      </button>
      <p className="text-center text-sm text-slate-600 dark:text-slate-400">
        {t("noAccount")}{" "}
        <Link href={next ? `/register?next=${encodeURIComponent(next)}` : "/register"} className="font-medium underline">
          {t("submitRegister")}
        </Link>
      </p>
    </form>
  );
}

export function RegisterForm({ notice }: { notice: ShownNotice }) {
  const t = useTranslations("Auth");
  const locale = useLocale();
  const [state, action, pending] = useActionState(registerAction, undefined);
  const next = useSearchParams().get("next") ?? "";
  useFullRedirect(state?.redirectTo);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={next} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <Field label={t("name")} name="name" autoComplete="name" required minLength={2} maxLength={100} />
      <Field label={t("email")} name="email" type="email" autoComplete="email" required dir="ltr" />
      <Field
        label={t("password")}
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={10}
        maxLength={128}
        hint={t("passwordHint")}
        dir="ltr"
      />
      <ConsentField notice={notice}>{t.rich("consent", { link: noticeLink(notice) })}</ConsentField>
      <button type="submit" disabled={pending || !!state?.redirectTo} className={`${buttonClass} w-full`}>
        {pending ? t("pending") : t("submitRegister")}
      </button>
      <p className="text-center text-sm text-slate-600 dark:text-slate-400">
        {t("haveAccount")}{" "}
        <Link href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"} className="font-medium underline">
          {t("submitLogin")}
        </Link>
      </p>
    </form>
  );
}

function Success({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
      {children}
    </p>
  );
}

export function ForgotPasswordForm() {
  const t = useTranslations("Auth");
  const locale = useLocale();
  const [state, action, pending] = useActionState(requestPasswordResetAction, undefined);
  if (state?.ok) return <Success>{t("resetSent")}</Success>;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <Field label={t("email")} name="email" type="email" autoComplete="email" required dir="ltr" />
      <button type="submit" disabled={pending} className={`${buttonClass} w-full`}>
        {pending ? t("pending") : t("sendResetLink")}
      </button>
    </form>
  );
}

export function ResetPasswordForm() {
  const t = useTranslations("Auth");
  const token = useSearchParams().get("token") ?? "";
  const [state, action, pending] = useActionState(resetPasswordAction, undefined);
  if (state?.ok) {
    return (
      <div className="space-y-4">
        <Success>{t("resetDone")}</Success>
        <Link href="/login" className={`${buttonClass} w-full`}>{t("submitLogin")}</Link>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <Field label={t("newPassword")} name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} hint={t("passwordHint")} dir="ltr" />
      <Field label={t("confirmPassword")} name="confirm" type="password" autoComplete="new-password" required minLength={10} maxLength={128} dir="ltr" />
      <button type="submit" disabled={pending} className={`${buttonClass} w-full`}>
        {pending ? t("pending") : t("savePassword")}
      </button>
      {state?.error === "resetInvalid" ? (
        <p className="text-center text-sm"><Link href="/forgot-password" className="underline">{t("requestNewLink")}</Link></p>
      ) : null}
    </form>
  );
}
