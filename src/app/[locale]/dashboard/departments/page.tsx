import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { JOB_APPROVERS } from "@/lib/roles";
import { DepartmentForm } from "./department-form";

export default async function DepartmentsPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, JOB_APPROVERS);
  const [t, companies, departments] = await Promise.all([
    getTranslations("Departments"),
    companyOptions(user, locale),
    db.department.findMany({
      where: user.companyId ? { companyId: user.companyId } : {},
      orderBy: { nameEn: "asc" },
      include: { company: { select: { nameAr: true, nameEn: true } }, _count: { select: { jobs: true } } },
    }),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <DepartmentForm companies={companies} />
      {departments.length === 0 ? (
        <p className="text-slate-500">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {departments.map((d) => (
            <li key={d.id} className="flex items-center justify-between px-4 py-3">
              <span>
                {locale === "ar" ? d.nameAr : d.nameEn}
                {companies.length > 1 ? <span className="ms-2 text-sm text-slate-500">{locale === "ar" ? d.company.nameAr : d.company.nameEn}</span> : null}
              </span>
              <span className="text-sm text-slate-500">{t("jobsCount", { count: d._count.jobs })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
