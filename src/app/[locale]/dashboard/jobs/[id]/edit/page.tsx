import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { APP_TIMEZONE } from "@/lib/pipeline";
import { departmentOptions, getJobCopy, getJobForEdit, staffOptions, stageTemplateOptions } from "@/lib/job-admin";
import { CopyJobForm } from "@/components/jobs/copy-job-form";
import { JobForm } from "@/components/jobs/job-form";

export default async function EditJobPage({ params, searchParams }: PageProps<"/[locale]/dashboard/jobs/[id]/edit">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["jobs.edit"]);
  const [{ id }, { from }] = await Promise.all([params, searchParams]);
  const [t, job, companies, templates] = await Promise.all([
    getTranslations("Jobs"),
    getJobForEdit(user, id),
    companyOptions(user, locale),
    stageTemplateOptions(user, locale),
  ]);
  if (!job) notFound();
  // أسئلة وظيفة وصلتها طلبات مقفلة، فلا يُستبدل محتواها
  const open = !job.hasApplications;
  const copy = open && from !== id ? await getJobCopy(user, from) : null;
  const [departments, staff] = await Promise.all([
    departmentOptions(user, locale, { selected: [job.values.departmentId] }),
    staffOptions({ selected: job.values.hiringManagerId, ...(user.companyId ? { companyId: user.companyId } : {}) }),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("editJob")}</h1>
      {open ? <CopyJobForm title={copy ? (locale === "ar" ? copy.values.titleAr : copy.values.titleEn) : null} missing={!!from && !copy} into={id} /> : null}
      <JobForm key={copy ? String(from) : ""} initial={{ ...job.values, ...copy?.content }} companies={companies} departments={departments} templates={templates} staff={staff} timeZone={APP_TIMEZONE} hasApplications={job.hasApplications} />
    </div>
  );
}
