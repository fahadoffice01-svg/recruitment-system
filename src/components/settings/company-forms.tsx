"use client";

import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { archiveCompanyAction, saveCompanyAction } from "@/actions/companies";
import { ConfirmButton } from "@/components/confirm-button";
import { Field, FormError, buttonClass } from "@/components/ui";

export function CompanyForm({ company }: { company?: { id: string; version: string; nameAr: string; nameEn: string } }) {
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
