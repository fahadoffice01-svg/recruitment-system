"use client";

import { startTransition, useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { joinPoolAction } from "@/actions/talent-pool";
import { FormError, secondaryButtonClass } from "@/components/ui";
import { PoolField, type PoolChoice } from "@/components/candidate/pool-field";

export function PoolForm({ options, renew }: { options: PoolChoice[]; renew?: boolean }) {
  const t = useTranslations("TalentPool");
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState(joinPoolAction, undefined);
  return (
    <form
      action={dispatch}
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => dispatch(formData));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <PoolField key={options.map((o) => o.text).join()} options={options} required />
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t(renew ? "renew" : "join")}</button>
    </form>
  );
}
