"use client";

import { useActionState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { loginAction, registerAction } from "@/actions/auth";
import { Link } from "@/i18n/navigation";
import { Field, FormError, buttonClass } from "./ui";

function useFullRedirect(href: string | undefined) {
  useEffect(() => {
    if (href) window.location.assign(href);
  }, [href]);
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

export function RegisterForm() {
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
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="consent" required className="mt-1" />
        <span>{t("consent")}</span>
      </label>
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
