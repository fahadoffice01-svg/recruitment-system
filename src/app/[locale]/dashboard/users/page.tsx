import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { setManagerAction, toggleActiveAction, updateRoleAction } from "@/actions/users";
import { secondaryButtonClass, inputClass } from "@/components/ui";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { STAFF_ROLES } from "@/lib/roles";
import { CreateUserForm } from "./create-user-form";

export default async function UsersPage() {
  const locale = await rootLocale();
  const admin = await requireRole(locale, ["ADMIN"]);
  const [t, tRoles, staff, candidateCount] = await Promise.all([
    getTranslations("Users"),
    getTranslations("Roles"),
    db.user.findMany({
      where: { role: { in: [...STAFF_ROLES] } },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, email: true, role: true, isActive: true, managerId: true },
    }),
    db.user.count({ where: { role: "CANDIDATE" } }),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-6 py-12">
      <div>
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-400">{t("subtitle")}</p>
        <p className="mt-1 text-sm text-slate-500">{t("candidates", { count: candidateCount })}</p>
      </div>

      <CreateUserForm />

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full text-start text-sm">
          <thead className="bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3 text-start font-medium">{t("colName")}</th>
              <th className="px-4 py-3 text-start font-medium">{t("colEmail")}</th>
              <th className="px-4 py-3 text-start font-medium">{t("colRole")}</th>
              <th className="px-4 py-3 text-start font-medium">{t("colManager")}</th>
              <th className="px-4 py-3 text-start font-medium">{t("colStatus")}</th>
              <th className="px-4 py-3 text-start font-medium">{t("colActions")}</th>
            </tr>
          </thead>
          <tbody>
            {staff.map((user) => {
              const isSelf = user.id === admin.id;
              return (
                <tr key={user.id} className="border-t border-slate-200 dark:border-slate-800">
                  <td className="px-4 py-3">
                    {user.name}
                    {isSelf ? <span className="ms-2 text-xs text-slate-500">({t("you")})</span> : null}
                  </td>
                  <td className="px-4 py-3" dir="ltr">{user.email}</td>
                  <td className="px-4 py-3">
                    {isSelf ? (
                      tRoles(user.role)
                    ) : (
                      <form action={updateRoleAction} className="flex items-center gap-2">
                        <input type="hidden" name="locale" value={locale} />
                        <input type="hidden" name="userId" value={user.id} />
                        <select name="role" defaultValue={user.role} className={`${inputClass} w-auto`}>
                          {STAFF_ROLES.map((role) => (
                            <option key={role} value={role}>{tRoles(role)}</option>
                          ))}
                        </select>
                        <button type="submit" className={secondaryButtonClass}>{t("save")}</button>
                      </form>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <form action={setManagerAction} className="flex items-center gap-2">
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="userId" value={user.id} />
                      <select name="managerId" defaultValue={user.managerId ?? ""} aria-label={t("colManager")} className={`${inputClass} w-auto`}>
                        <option value="">{t("noManager")}</option>
                        {staff.filter((m) => m.id !== user.id && (m.isActive || m.id === user.managerId)).map((m) => (
                          <option key={m.id} value={m.id}>{m.name ?? m.email}</option>
                        ))}
                      </select>
                      <button type="submit" className={secondaryButtonClass}>{t("setManager")}</button>
                    </form>
                  </td>
                  <td className="px-4 py-3">
                    <span className={user.isActive ? "text-green-700 dark:text-green-400" : "text-slate-500"}>
                      {user.isActive ? t("active") : t("inactive")}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {isSelf ? null : (
                      <form action={toggleActiveAction}>
                        <input type="hidden" name="locale" value={locale} />
                        <input type="hidden" name="userId" value={user.id} />
                        <button type="submit" className={secondaryButtonClass}>
                          {user.isActive ? t("deactivate") : t("activate")}
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
