import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { JOB_APPROVERS } from "@/lib/roles";
import { DepartmentForm, EditDepartmentForm } from "./department-form";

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

  const sectors = [...new Set(departments.flatMap((d) => d.sector ?? []))];

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <datalist id="sectors">{sectors.map((s) => <option key={s} value={s} />)}</datalist>
      <DepartmentForm companies={companies} />
      {departments.length === 0 ? (
        <p className="text-slate-500">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {departments.map((d) => (
            <li key={d.id} data-department={d.id} className="px-4 py-3">
              <details>
              <summary className="cursor-pointer">
                {locale === "ar" ? d.nameAr : d.nameEn}
                {companies.length > 1 ? <span className="ms-2 text-sm text-slate-500">{locale === "ar" ? d.company.nameAr : d.company.nameEn}</span> : null}
                {d.sector ? <span className="ms-2 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs dark:bg-slate-800"><bdi>{d.sector}</bdi></span> : null}
                <span className="ms-2 text-sm text-slate-500">{t("jobsCount", { count: d._count.jobs })}</span>
              </summary>
              <EditDepartmentForm department={{ id: d.id, version: d.updatedAt.toISOString(), nameAr: d.nameAr, nameEn: d.nameEn, sector: d.sector }} />
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
