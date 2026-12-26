import { useTranslations } from "next-intl";
import { STAFF_ROLES } from "@/lib/roles";

/** الأدوار الجاهزة ثم ما أنشأته الشركة */
export function RoleOptions({ customRoles }: { customRoles: { id: string; name: string }[] }) {
  const t = useTranslations("Roles");
  return (
    <>
      {STAFF_ROLES.map((role) => <option key={role} value={role}>{t(role)}</option>)}
      {customRoles.length ? (
        <optgroup label={t("custom")}>
          {customRoles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </optgroup>
      ) : null}
    </>
  );
}
