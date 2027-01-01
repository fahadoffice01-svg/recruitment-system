import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { RequisitionForm } from "@/components/requisition-form";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { departmentOptions, getJobCopy, staffOptions } from "@/lib/job-admin";
import { utcToZonedLocal } from "@/lib/pipeline";
import { STAFF_ROLES, can } from "@/lib/roles";

/** طلب احتياج: لأي موظف، ومنه المدير المباشر الذي لا ينشئ الوظائف */
export default async function NewRequisitionPage({ searchParams }: PageProps<"/[locale]/dashboard/requisitions/new">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  await connection();
  const { from } = await searchParams;
  const [t, companies, departments, staff, copy] = await Promise.all([
    getTranslations("Requisitions"),
    companyOptions(user, locale),
    departmentOptions(user, locale),
    staffOptions(user.companyId ? { companyId: user.companyId } : {}),
    // الراتب والمدير من وظيفة سابقة لمن يرى الوظائف ويعدّلها
    can(user, "jobs.edit") ? getJobCopy(user, from) : null,
  ]);
  const past = copy?.values;
  const sameCompany = !!past && companies.some((c) => c.id === past.companyId);
  const manager = sameCompany && staff.some((s) => s.id === past.hiringManagerId) ? past.hiringManagerId : user.id;
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("new")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("newIntro")}</p>
        {past ? <p role="status" className="text-sm" dir="auto">{t("copied", { title: locale === "ar" ? past.titleAr : past.titleEn })}</p> : null}
      </div>
      <RequisitionForm
        key={past ? String(from) : ""}
        initial={{
          titleAr: past?.titleAr ?? "",
          titleEn: past?.titleEn ?? "",
          companyId: sameCompany ? past.companyId : (companies[0]?.id ?? ""),
          departmentId: sameCompany ? past.departmentId : "",
          hiringManagerId: manager,
          location: past?.location ?? "",
          otherLocations: past?.otherLocations ?? [],
          employmentType: past?.employmentType ?? "FULL_TIME",
          workplaceType: past?.workplaceType ?? "ONSITE",
          openings: "1",
          salaryMin: past?.salaryMin ?? "",
          salaryMax: past?.salaryMax ?? "",
          reason: "NEW", justification: "", neededBy: "" }}
        companies={companies}
        departments={departments}
        staff={staff}
        today={utcToZonedLocal(new Date()).slice(0, 10)}
      />
    </div>
  );
}
