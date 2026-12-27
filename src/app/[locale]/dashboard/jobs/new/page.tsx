import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { APP_TIMEZONE } from "@/lib/pipeline";
import { departmentOptions, staffOptions, stageTemplateOptions } from "@/lib/job-admin";
import { Link } from "@/i18n/navigation";
import { EMPTY_JOB, JobForm } from "@/components/jobs/job-form";

export default async function NewJobPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["jobs.edit"]);
  await connection();
  const [t, all, required, departments, templates, staff] = await Promise.all([
    getTranslations("Jobs"),
    companyOptions(user, locale),
    db.company.findMany({ where: { requireRequisition: true }, select: { id: true } }),
    departmentOptions(user, locale),
    stageTemplateOptions(user, locale),
    // موظف المجموعة يختار الشركة في النموذج، فتُصفّى القائمة هناك
    staffOptions(user.companyId ? { companyId: user.companyId } : {}),
  ]);

  const companies = all.filter((c) => !required.some((r) => r.id === c.id));

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("newJob")}</h1>
      {companies.length < all.length ? (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {t(companies.length ? "requisitionSome" : "requisitionOnly")} <Link href="/dashboard/requisitions/new" className="underline">{t("requisitionLink")}</Link>
        </p>
      ) : null}
      {companies.length ? <JobForm initial={EMPTY_JOB} companies={companies} departments={departments} templates={templates} staff={staff} timeZone={APP_TIMEZONE} /> : null}
    </div>
  );
}
