import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { APP_TIMEZONE } from "@/lib/pipeline";
import { departmentOptions, getJobCopy, staffOptions, stageTemplateOptions } from "@/lib/job-admin";
import { Link } from "@/i18n/navigation";
import { CopyJobForm } from "@/components/jobs/copy-job-form";
import { EMPTY_JOB, JobForm } from "@/components/jobs/job-form";

export default async function NewJobPage({ searchParams }: PageProps<"/[locale]/dashboard/jobs/new">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["jobs.edit"]);
  await connection();
  const { from } = await searchParams;
  const [t, all, required, departments, templates, staff, copy] = await Promise.all([
    getTranslations("Jobs"),
    companyOptions(user, locale),
    db.company.findMany({ where: { requireRequisition: true }, select: { id: true } }),
    departmentOptions(user, locale),
    stageTemplateOptions(user, locale),
    // موظف المجموعة يختار الشركة في النموذج، فتُصفّى القائمة هناك
    staffOptions(user.companyId ? { companyId: user.companyId } : {}),
    getJobCopy(user, from),
  ]);

  const companies = all.filter((c) => !required.some((r) => r.id === c.id));
  // شركة لا تُضاف إليها وظيفة الآن: يُنسخ الإعلان دون شركته وقسمه ومديره
  const own = copy && companies.some((c) => c.id === copy.values.companyId) ? {} : { companyId: "", departmentId: "", hiringManagerId: "" };
  const initial = copy ? { ...copy.values, ...own } : EMPTY_JOB;
  const stages = copy?.stages.map((s) => (locale === "ar" ? s.nameAr : s.nameEn)).join("\n");
  const templateId = templates.find((x) => x.stages.join("\n") === stages && (!x.companyId || x.companyId === initial.companyId))?.id;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("newJob")}</h1>
      {companies.length < all.length ? (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {t(companies.length ? "requisitionSome" : "requisitionOnly")} <Link href="/dashboard/requisitions/new" className="underline">{t("requisitionLink")}</Link>
        </p>
      ) : null}
      {companies.length ? <CopyJobForm title={copy ? (locale === "ar" ? copy.values.titleAr : copy.values.titleEn) : null} missing={!!from && !copy} /> : null}
      {companies.length ? <JobForm key={copy ? String(from) : ""} initial={initial} templateId={templateId} companies={companies} departments={departments} templates={templates} staff={staff} timeZone={APP_TIMEZONE} /> : null}
    </div>
  );
}
