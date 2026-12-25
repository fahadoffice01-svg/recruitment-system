"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { uploadDocumentAction } from "@/actions/candidate";
import { FormError, secondaryButtonClass } from "@/components/ui";

export function DocumentUpload({ locale, applicationId, requirementId, name, replace }: { locale: string; applicationId: string; requirementId: string; name: string; replace: boolean }) {
  const t = useTranslations("Account");
  const [state, action, pending] = useActionState(uploadDocumentAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="requirementId" value={requirementId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <div className="flex flex-wrap items-center gap-3">
        <input type="file" name="document" required accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" aria-label={t("documentFile", { name })} className="block max-w-full text-sm" />
        <button type="submit" disabled={pending} className={secondaryButtonClass}>{t(pending ? "documentUploading" : replace ? "documentReplace" : "documentUpload")}</button>
      </div>
    </form>
  );
}
