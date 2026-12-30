"use client";

import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { deleteAccountAction, updateProfileAction, uploadResumeAction } from "@/actions/candidate";
import { CityField } from "@/components/city-field";
import { Field, FormError, buttonClass } from "@/components/ui";

function Saved({ text }: { text: string }) {
  return (
    <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950 dark:text-green-300">
      {text}
    </p>
  );
}

export type ProfileValues = {
  name: string;
  phone: string;
  city: string;
  yearsOfExperience: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
};

export function ProfileForm({ initial }: { initial: ProfileValues }) {
  const t = useTranslations("Profile");
  const locale = useLocale();
  const [state, action, pending] = useActionState(updateProfileAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <Saved text={t("saved")} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("name")} name="name" defaultValue={initial.name} required minLength={2} maxLength={100} />
        <Field label={t("phone")} name="phone" type="tel" defaultValue={initial.phone} dir="ltr" />
        <CityField label={t("city")} name="city" defaultValue={initial.city} />
        <Field label={t("years")} name="yearsOfExperience" type="number" min={0} max={60} defaultValue={initial.yearsOfExperience} />
        <Field label={t("linkedin")} name="linkedinUrl" type="url" defaultValue={initial.linkedinUrl} dir="ltr" />
        <Field label={t("github")} name="githubUrl" type="url" defaultValue={initial.githubUrl} dir="ltr" />
        <Field label={t("portfolio")} name="portfolioUrl" type="url" defaultValue={initial.portfolioUrl} dir="ltr" />
      </div>
      <button type="submit" disabled={pending} className={buttonClass}>{t("save")}</button>
    </form>
  );
}

export function UploadResumeForm() {
  const t = useTranslations("Profile");
  const locale = useLocale();
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(uploadResumeAction, undefined);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <Saved text={t("uploaded")} /> : null}
      <input
        type="file"
        name="resume"
        required
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="block text-sm"
        aria-label={t("upload")}
      />
      <p className="text-xs text-slate-500">{t("uploadHint")}</p>
      <button type="submit" disabled={pending} className={buttonClass}>{t("upload")}</button>
    </form>
  );
}

export function DeleteAccountForm() {
  const t = useTranslations("Profile");
  const tAuth = useTranslations("Auth");
  const locale = useLocale();
  const [state, action, pending] = useActionState(deleteAccountAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("deleteBody")}</p>
      <Field label={tAuth("email")} name="confirm" type="email" required dir="ltr" autoComplete="off" />
      <button
        type="submit"
        disabled={pending}
        className="inline-flex items-center justify-center rounded-md bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-600 disabled:opacity-60"
      >
        {t("deleteButton")}
      </button>
    </form>
  );
}
