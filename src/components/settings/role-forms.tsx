"use client";

import { startTransition, useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { deleteRoleAction, saveRoleAction, type RoleState } from "@/actions/roles";
import { ConfirmButton } from "@/components/confirm-button";
import { Field, FormError, buttonClass } from "@/components/ui";
import { PERMISSIONS, normalizePermissions, permissionKey, type Permission } from "@/lib/roles";
import { useReady } from "@/components/use-ready";

type Role = { id: string; version: string; nameAr: string; nameEn: string; permissions: Permission[] };

export function RoleForm({ role }: { role?: Role }) {
  const t = useTranslations("CustomRoles");
  const locale = useLocale();
  // نموذج الإضافة يفرغ بعد الحفظ، ونموذج التعديل يعيد بناء حقوله من القيم المحفوظة
  const ready = useReady();
  const [{ result, added }, dispatch, pending] = useActionState(
    async (prev: { result: RoleState; added: number }, formData: FormData) => {
      const result = await saveRoleAction(undefined, formData);
      return { result, added: prev.added + (result?.ok ? 1 : 0) };
    },
    { result: undefined, added: 0 },
  );
  return (
    <form
      action={dispatch}
      onSubmit={(e) => {
        // خاصية action تعيد الحقول إلى قيمها الأولى بعد كل محاولة، ولو رُفض الحفظ
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        startTransition(() => dispatch(formData));
      }}
    >
      <fieldset disabled={!ready} className="min-w-0 space-y-4">
        <input type="hidden" name="locale" value={locale} />
        {role ? (
          <>
            <input type="hidden" name="roleId" value={role.id} />
            <input type="hidden" name="version" value={role.version} />
          </>
        ) : null}
        <FormError message={result?.error ? t(`errors.${result.error}`) : undefined} />
        {result?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
        <Fields key={role?.version ?? added} role={role} />
        <button type="submit" disabled={!ready || pending} className={buttonClass}>{t(role ? "save" : "add")}</button>
      </fieldset>
    </form>
  );
}

function Fields({ role }: { role?: Role }) {
  const t = useTranslations("CustomRoles");
  const [names, setNames] = useState({ nameAr: role?.nameAr ?? "", nameEn: role?.nameEn ?? "" });
  const [chosen, setChosen] = useState<Permission[]>(role?.permissions ?? []);
  const active = normalizePermissions(chosen);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("nameAr")} name="nameAr" value={names.nameAr} onChange={(e) => setNames({ ...names, nameAr: e.target.value })} required minLength={2} maxLength={100} dir="rtl" />
        <Field label={t("nameEn")} name="nameEn" value={names.nameEn} onChange={(e) => setNames({ ...names, nameEn: e.target.value })} required minLength={2} maxLength={100} dir="ltr" />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t("choose")}</legend>
        {PERMISSIONS.map((p) => {
          // تتطلبها صلاحية أخرى مختارة، فتبقى مفعّلة معها
          const required = normalizePermissions(chosen.filter((c) => c !== p)).includes(p);
          return (
            <label key={p} className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                name="permissions"
                value={p}
                className="mt-1"
                checked={active.includes(p)}
                disabled={required}
                onChange={(e) => setChosen(e.target.checked ? [...chosen, p] : chosen.filter((c) => c !== p))}
              />
              <span>
                <span className="font-medium">{t(`permissions.${permissionKey(p)}.title`)}</span>
                <span className="block text-slate-600 dark:text-slate-400">{t(`permissions.${permissionKey(p)}.hint`)}{required ? ` ${t("required")}` : ""}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
    </>
  );
}

export function DeleteRoleForm({ roleId }: { roleId: string }) {
  const t = useTranslations("CustomRoles");
  const locale = useLocale();
  const [state, action] = useActionState(deleteRoleAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="roleId" value={roleId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <ConfirmButton message={t("deleteConfirm")}>{t("delete")}</ConfirmButton>
    </form>
  );
}
