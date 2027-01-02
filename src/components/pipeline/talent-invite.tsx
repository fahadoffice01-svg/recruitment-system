"use client";

import { startTransition, useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inviteTalentAction } from "@/actions/talent-pool";
import { FormError, secondaryButtonClass } from "@/components/ui";

export function TalentInviteForm({ profileId, jobId }: { profileId: string; jobId: string }) {
  const t = useTranslations("TalentPool");
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState(inviteTalentAction, undefined);
  return (
    <form
      action={dispatch}
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => dispatch(formData));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="profileId" value={profileId} />
      <input type="hidden" name="jobId" value={jobId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("invite")}</button>
    </form>
  );
}
