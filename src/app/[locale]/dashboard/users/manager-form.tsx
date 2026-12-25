"use client";

import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { setManagerAction } from "@/actions/users";
import { inputClass, secondaryButtonClass } from "@/components/ui";

/** المدير يُختار ببريده من قائمة اقتراحات واحدة للصفحة كلها، فلا تتكرر قائمة الموظفين في كل صف */
export function ManagerForm({ userId, managerEmail, listId }: { userId: string; managerEmail: string; listId: string }) {
  const t = useTranslations("Users");
  const locale = useLocale();
  const [state, action, pending] = useActionState(setManagerAction, undefined);
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="userId" value={userId} />
      <div className="flex items-center gap-2">
        <input
          key={managerEmail}
          type="email"
          name="managerEmail"
          list={listId}
          defaultValue={state?.email ?? managerEmail}
          placeholder={t("noManager")}
          aria-label={t("colManager")}
          autoComplete="off"
          dir="ltr"
          className={`${inputClass} w-52`}
        />
        <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("setManager")}</button>
      </div>
      {state?.error ? <p role="alert" className="text-xs text-red-700 dark:text-red-300">{t("managerNotFound")}</p> : null}
    </form>
  );
}
