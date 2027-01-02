"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { createStaffAction } from "@/actions/users";
import { RoleOptions } from "@/components/role-options";
import { Field, FormError, buttonClass, inputClass } from "@/components/ui";
import { useReady } from "@/components/use-ready";

export function CreateUserForm({ companies, customRoles, sso }: { companies: { id: string; name: string }[]; customRoles: { id: string; name: string }[]; sso: boolean }) {
  const t = useTranslations("Users");
  const tAuth = useTranslations("Auth");
  const locale = useLocale();
  const formRef = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(createStaffAction, undefined);

  const ready = useReady();
  const [role, setRole] = useState("RECRUITER");

  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} className="space-y-4 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
      <h2 className="text-lg font-semibold">{t("addTitle")}</h2>
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? tAuth(`errors.${state.error}`) : undefined} />
      {state?.ok ? (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950 dark:text-green-300">
          {t("added")}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tAuth("name")} name="name" required minLength={2} maxLength={100} />
        <Field label={tAuth("email")} name="email" type="email" required dir="ltr" />
        <Field
          label={tAuth("password")}
          name="password"
          type="password"
          autoComplete="new-password"
          required={!sso}
          minLength={10}
          maxLength={128}
          hint={sso ? t("passwordOptional") : tAuth("passwordHint")}
          dir="ltr"
        />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t("role")}</span>
          <select name="role" className={inputClass} value={role} disabled={!ready} onChange={(e) => setRole(e.target.value)}>
            <RoleOptions customRoles={customRoles} />
          </select>
        </label>
        {companies.length > 1 && role !== "ADMIN" ? (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t("colScope")}</span>
            <select name="companyId" className={inputClass}>
              <option value="">{t("wholeGroup")}</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <span className="block text-xs text-slate-500">{t("scopeHint")}</span>
          </label>
        ) : null}
      </div>
      <button type="submit" disabled={!ready || pending} className={buttonClass}>
        {pending ? tAuth("pending") : t("add")}
      </button>
    </form>
  );
}
