import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { setCompanyAction, toggleActiveAction, updateRoleAction } from "@/actions/users";
import { secondaryButtonClass, inputClass } from "@/components/ui";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { STAFF_ROLES } from "@/lib/roles";
import { Link } from "@/i18n/navigation";
import type { Prisma } from "@/generated/prisma/client";
import { CreateUserForm } from "./create-user-form";
import { ManagerForm } from "./manager-form";

const PAGE_SIZE = 50;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function UsersPage({ searchParams }: PageProps<"/[locale]/dashboard/users">) {
  const locale = await rootLocale();
  const admin = await requireRole(locale, ["ADMIN"]);
  const sp = await searchParams;
  const q = one(sp.q).trim().slice(0, 100);
  const page = Math.max(Math.trunc(Number(one(sp.page))) || 1, 1);
  const isStaff = { role: { in: [...STAFF_ROLES] } } satisfies Prisma.UserWhereInput;
  const where: Prisma.UserWhereInput = q
    ? { ...isStaff, OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] }
    : isStaff;
  const [t, tRoles, tPipeline, staff, total, managers, candidateCount, companies] = await Promise.all([
    getTranslations("Users"),
    getTranslations("Roles"),
    getTranslations("Pipeline"),
    db.user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: { id: true, name: true, email: true, role: true, isActive: true, companyId: true, company: { select: { nameAr: true, nameEn: true } }, manager: { select: { email: true } } },
    }),
    db.user.count({ where }),
    db.user.findMany({ where: { ...isStaff, isActive: true }, orderBy: { name: "asc" }, select: { email: true, name: true } }),
    db.user.count({ where: { role: "CANDIDATE" } }),
    companyOptions(admin, locale),
  ]);
  // موظف شركة أُرشفت يبقى نقله متاحًا ولو بقيت شركة واحدة
  const scoped = companies.length > 1 || staff.some((u) => u.companyId);
  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const pageHref = (n: number) => `/dashboard/users?${new URLSearchParams({ ...(q ? { q } : {}), page: String(n) })}`;

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-6 py-12">
      <div>
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-400">{t("subtitle")}</p>
        <p className="mt-1 text-sm text-slate-500">{t("candidates", { count: candidateCount })}</p>
      </div>

      <CreateUserForm companies={companies} />

      <form className="flex gap-2" role="search">
        <input type="search" name="q" defaultValue={q} placeholder={t("search")} aria-label={t("search")} className={`${inputClass} max-w-sm`} />
        <button type="submit" className={secondaryButtonClass}>{t("searchButton")}</button>
      </form>
      <datalist id="staff-emails">
        {managers.map((m) => (
          <option key={m.email} value={m.email}>{m.name ?? m.email}</option>
        ))}
      </datalist>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full text-start text-sm">
          <thead className="bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3 text-start font-medium">{t("colName")}</th>
              <th className="px-4 py-3 text-start font-medium">{t("colEmail")}</th>
              <th className="px-4 py-3 text-start font-medium">{t("colRole")}</th>
              {scoped ? <th className="px-4 py-3 text-start font-medium">{t("colScope")}</th> : null}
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
                        <select name="role" defaultValue={user.role} className={`${inputClass} !w-44`}>
                          {STAFF_ROLES.map((role) => (
                            <option key={role} value={role}>{tRoles(role)}</option>
                          ))}
                        </select>
                        <button type="submit" className={secondaryButtonClass}>{t("save")}</button>
                      </form>
                    )}
                  </td>
                  {scoped ? (
                    <td className="px-4 py-3">
                      {user.role === "ADMIN" ? (
                        t("wholeGroup")
                      ) : (
                        <form action={setCompanyAction} className="flex items-center gap-2">
                          <input type="hidden" name="locale" value={locale} />
                          <input type="hidden" name="userId" value={user.id} />
                          <select name="companyId" defaultValue={user.companyId ?? ""} aria-label={t("colScope")} className={`${inputClass} !w-44`}>
                            <option value="">{t("wholeGroup")}</option>
                            {user.companyId && user.company && !companies.some((c) => c.id === user.companyId) ? (
                              <option value={user.companyId}>{locale === "ar" ? user.company.nameAr : user.company.nameEn}</option>
                            ) : null}
                            {companies.map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                          <button type="submit" className={secondaryButtonClass}>{t("setScope")}</button>
                        </form>
                      )}
                    </td>
                  ) : null}
                  <td className="px-4 py-3">
                    <ManagerForm userId={user.id} managerEmail={user.manager?.email ?? ""} listId="staff-emails" />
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
      {staff.length === 0 ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("noResults")}</p> : null}
      {pages > 1 ? (
        <nav className="flex items-center justify-center gap-3 text-sm" aria-label={tPipeline("pagination")}>
          {page > 1 ? <Link href={pageHref(page - 1)} className={secondaryButtonClass}>{tPipeline("prev")}</Link> : null}
          <span>{tPipeline("pageOf", { page, pages })}</span>
          {page < pages ? <Link href={pageHref(page + 1)} className={secondaryButtonClass}>{tPipeline("next")}</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}
