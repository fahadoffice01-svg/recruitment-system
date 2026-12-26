"use client";

import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { updateRoleAction } from "@/actions/users";
import { RoleOptions } from "@/components/role-options";
import { inputClass, secondaryButtonClass } from "@/components/ui";

/** current دور جاهز أو معرّف دور أنشأته الشركة */
export function UserRoleForm({ userId, current, customRoles }: { userId: string; current: string; customRoles: { id: string; name: string }[] }) {
  const t = useTranslations("Users");
  const locale = useLocale();
  const [state, action, pending] = useActionState(updateRoleAction, undefined);
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="userId" value={userId} />
      <div className="flex items-center gap-2">
        <select key={current} name="role" defaultValue={current} aria-label={t("colRole")} className={`${inputClass} !w-44`}>
          <RoleOptions customRoles={customRoles} />
        </select>
        <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("save")}</button>
      </div>
      {state?.error ? <p role="alert" className="text-xs text-red-700 dark:text-red-300">{t("roleGone")}</p> : null}
    </form>
  );
}
