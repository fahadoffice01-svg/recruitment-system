import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { DeleteRoleForm, RoleForm } from "@/components/settings/role-forms";
import { Section } from "@/components/ui-extra";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { PERMISSIONS, ROLE_PERMISSIONS, STAFF_ROLES, normalizePermissions, permissionKey } from "@/lib/roles";

/** الأدوار الجاهزة وصلاحياتها، وما تنشئه الشركة منها */
export default async function RolesPage() {
  const locale = await rootLocale();
  await requireRole(locale, ["ADMIN"]);
  const [t, tRoles, roles] = await Promise.all([
    getTranslations("CustomRoles"),
    getTranslations("Roles"),
    db.customRole.findMany({ orderBy: { createdAt: "asc" }, include: { _count: { select: { users: true } } } }),
  ]);
  const ar = locale === "ar";

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
      </div>

      {roles.map((r) => (
        <details key={r.id} data-role={r.id} className="rounded-xl border border-slate-200 p-6 dark:border-slate-800">
          <summary className="cursor-pointer">
            <span className="font-semibold">{ar ? r.nameAr : r.nameEn}</span>
            <span className="ms-2 text-sm text-slate-500">{t("usersCount", { count: r._count.users })}</span>
            <span className="mt-1 block text-sm text-slate-600 dark:text-slate-400">{normalizePermissions(r.permissions).map((p) => t(`permissions.${permissionKey(p)}.title`)).join(ar ? "، " : ", ")}</span>
          </summary>
          <div className="mt-4 space-y-4">
            <RoleForm role={{ id: r.id, version: r.updatedAt.toISOString(), nameAr: r.nameAr, nameEn: r.nameEn, permissions: normalizePermissions(r.permissions) }} />
            {r._count.users ? <p className="text-sm text-slate-500">{t("deleteHint")}</p> : <DeleteRoleForm roleId={r.id} />}
          </div>
        </details>
      ))}

      <Section title={t("new")}>
        <RoleForm />
      </Section>

      <Section title={t("builtIn")}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-2 text-start font-medium">{t("permission")}</th>
                {STAFF_ROLES.map((role) => <th key={role} className="px-3 py-2 font-medium">{tRoles(role)}</th>)}
              </tr>
            </thead>
            <tbody>
              {PERMISSIONS.map((p) => (
                <tr key={p} className="border-t border-slate-200 dark:border-slate-800">
                  <th scope="row" className="py-2 text-start font-normal">{t(`permissions.${permissionKey(p)}.title`)}</th>
                  {STAFF_ROLES.map((role) => (
                    <td key={role} className="px-3 py-2 text-center">
                      {ROLE_PERMISSIONS[role].includes(p) ? <span role="img" aria-label={t("yes")}>✓</span> : <span role="img" aria-label={t("no")} className="text-slate-400">–</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-slate-500">{t("builtInHint")}</p>
      </Section>
    </div>
  );
}
