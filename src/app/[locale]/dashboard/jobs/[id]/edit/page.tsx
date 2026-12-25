import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { APP_TIMEZONE } from "@/lib/pipeline";
import { JOB_EDITORS } from "@/lib/roles";
import { departmentOptions, getJobForEdit, staffOptions, stageTemplateOptions } from "@/lib/job-admin";
import { JobForm } from "@/components/jobs/job-form";

export default async function EditJobPage({ params }: PageProps<"/[locale]/dashboard/jobs/[id]/edit">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, JOB_EDITORS);
  const { id } = await params;
  const [t, job, companies, templates] = await Promise.all([
    getTranslations("Jobs"),
    getJobForEdit(user, id),
    companyOptions(user, locale),
    stageTemplateOptions(user, locale),
  ]);
  if (!job) notFound();
  const [departments, staff] = await Promise.all([
    departmentOptions(user, locale, { selected: [job.values.departmentId] }),
    staffOptions({ selected: job.values.hiringManagerId, ...(user.companyId ? { companyId: user.companyId } : {}) }),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("editJob")}</h1>
      <JobForm initial={job.values} companies={companies} departments={departments} templates={templates} staff={staff} timeZone={APP_TIMEZONE} hasApplications={job.applicationCount > 0} />
    </div>
  );
}
