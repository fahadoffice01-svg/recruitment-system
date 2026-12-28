import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { ArchiveForm, CompanyForm, LogoForm } from "@/components/settings/company-forms";
import { Section } from "@/components/ui-extra";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";

/** شركات المجموعة: لمدير النظام فقط */
export default async function CompaniesPage() {
  const locale = await rootLocale();
  await requireRole(locale, ["ADMIN"]);
  const [t, companies] = await Promise.all([
    getTranslations("Companies"),
    db.company.findMany({ orderBy: { createdAt: "asc" }, include: { _count: { select: { departments: true, jobs: true, staff: true } } } }),
  ]);
  const ar = locale === "ar";

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
      </div>
      {companies.map((c) => (
        <details key={c.id} data-company={c.id} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
          <summary className="cursor-pointer">
            <span className="font-semibold">{ar ? c.nameAr : c.nameEn}</span>
            {c.archivedAt ? <span className="ms-2 rounded-full bg-slate-200 px-2.5 py-0.5 text-xs dark:bg-slate-800">{t("archived")}</span> : null}
            <span className="mt-1 block text-sm text-slate-600 dark:text-slate-400">
              {t("counts", { departments: c._count.departments, jobs: c._count.jobs, staff: c._count.staff })}
            </span>
          </summary>
          <div className="mt-4 space-y-4">
            <CompanyForm key={c.updatedAt.toISOString()} company={{ id: c.id, version: c.updatedAt.toISOString(), nameAr: c.nameAr, nameEn: c.nameEn, requireRequisition: c.requireRequisition, talentPoolMonths: c.talentPoolMonths }} />
            <LogoForm companyId={c.id} logo={c.logo} name={ar ? c.nameAr : c.nameEn} />
            <ArchiveForm companyId={c.id} archived={!!c.archivedAt} />
          </div>
        </details>
      ))}
      <Section title={t("new")}>
        <CompanyForm key={companies.length} />
      </Section>
    </div>
  );
}
