"use client";

import { startTransition, useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { archiveCompanyAction, saveCompanyAction, setLogoAction } from "@/actions/companies";
import { CompanyLogo } from "@/components/company-logo";
import { ConfirmButton } from "@/components/confirm-button";
import { Field, FormError, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { MAX_LOGO_BYTES } from "@/lib/logo-type";
import { POOL_MONTHS } from "@/lib/validation";
import { useReady } from "@/components/use-ready";

export function CompanyForm({ company }: { company?: { id: string; version: string; nameAr: string; nameEn: string; requireRequisition: boolean; talentPoolMonths: number } }) {
  const t = useTranslations("Companies");
  const locale = useLocale();
  const [state, action, pending] = useActionState(saveCompanyAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      {company ? (
        <>
          <input type="hidden" name="companyId" value={company.id} />
          <input type="hidden" name="version" value={company.version} />
        </>
      ) : null}
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1"><Field label={t("nameAr")} name="nameAr" defaultValue={company?.nameAr} required minLength={2} maxLength={100} dir="rtl" /></div>
        <div className="min-w-48 flex-1"><Field label={t("nameEn")} name="nameEn" defaultValue={company?.nameEn} required minLength={2} maxLength={100} dir="ltr" /></div>
        <button type="submit" disabled={pending} className={buttonClass}>{t(company ? "save" : "add")}</button>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="requireRequisition" defaultChecked={company?.requireRequisition} className="mt-1" />
        <span>{t("requireRequisition")}<span className="block text-xs text-slate-500">{t("requireRequisitionHint")}</span></span>
      </label>
      <label className="block space-y-1.5 text-sm">
        <span>{t("talentPool")}<span className="block text-xs text-slate-500">{t("talentPoolHint")}</span></span>
        <select name="talentPoolMonths" defaultValue={company?.talentPoolMonths ?? 0} className={`${inputClass} max-w-48`}>
          {POOL_MONTHS.map((n) => <option key={n} value={n}>{t("talentPoolMonths", { count: n })}</option>)}
        </select>
      </label>
    </form>
  );
}

export function ArchiveForm({ companyId, archived }: { companyId: string; archived: boolean }) {
  const t = useTranslations("Companies");
  const locale = useLocale();
  const [state, action] = useActionState(archiveCompanyAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="change" value={archived ? "restore" : "archive"} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <ConfirmButton message={archived ? undefined : t("archiveConfirm")}>{t(archived ? "restore" : "archive")}</ConfirmButton>
    </form>
  );
}

export function LogoForm({ companyId, logo, name }: { companyId: string; logo: string | null; name: string }) {
  const t = useTranslations("Companies");
  const locale = useLocale();
  const ready = useReady();
  const [state, dispatch, pending] = useActionState(setLogoAction, undefined);
  const [tooLarge, setTooLarge] = useState(false);
  const error = tooLarge ? "logoTooLarge" : state?.error;
  return (
    <form
      action={dispatch}
      data-logo-form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const formData = new FormData(form, (e.nativeEvent as SubmitEvent).submitter);
        const file = formData.get("logo");
        // ملف كبير يرفضه الخادم قبل وصوله إلى الإجراء، فيُفحص هنا أولًا
        const large = formData.get("change") === "set" && file instanceof File && file.size > MAX_LOGO_BYTES;
        setTooLarge(large);
        if (large) return;
        startTransition(() => dispatch(formData));
        form.reset();
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="current" value={logo ?? ""} />
      <FormError message={error ? t(`errors.${error}`) : undefined} />
      {logo ? <CompanyLogo logo={logo} name={name} className="h-14" /> : null}
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium">{t("logo")}</span>
        <input type="file" name="logo" accept="image/png,image/jpeg" className="block w-full text-sm" />
        <span className="block text-xs text-slate-500">{t("logoHint", { kb: MAX_LOGO_BYTES / 1024 })}</span>
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="submit" name="change" value="set" disabled={!ready || pending} className={buttonClass}>{t("logoSave")}</button>
        {logo ? <button type="submit" name="change" value="remove" disabled={pending} className={secondaryButtonClass}>{t("logoRemove")}</button> : null}
      </div>
    </form>
  );
}
