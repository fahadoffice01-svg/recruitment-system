import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { APP_TIMEZONE } from "@/lib/pipeline";
import { JOB_EDITORS } from "@/lib/roles";
import { departmentOptions, staffOptions, stageTemplateOptions } from "@/lib/job-admin";
import { EMPTY_JOB, JobForm } from "@/components/jobs/job-form";

export default async function NewJobPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, JOB_EDITORS);
  const [t, companies, departments, templates, staff] = await Promise.all([
    getTranslations("Jobs"),
    companyOptions(user, locale),
    departmentOptions(user, locale),
    stageTemplateOptions(user, locale),
    // موظف المجموعة يختار الشركة في النموذج، فتُصفّى القائمة هناك
    staffOptions(user.companyId ? { companyId: user.companyId } : {}),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("newJob")}</h1>
      <JobForm initial={EMPTY_JOB} companies={companies} departments={departments} templates={templates} staff={staff} timeZone={APP_TIMEZONE} />
    </div>
  );
}
