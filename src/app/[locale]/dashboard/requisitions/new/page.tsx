import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { RequisitionForm } from "@/components/requisition-form";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { departmentOptions, staffOptions } from "@/lib/job-admin";
import { utcToZonedLocal } from "@/lib/pipeline";
import { STAFF_ROLES } from "@/lib/roles";

/** طلب احتياج: لأي موظف، ومنه المدير المباشر الذي لا ينشئ الوظائف */
export default async function NewRequisitionPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  await connection();
  const [t, companies, departments, staff] = await Promise.all([
    getTranslations("Requisitions"),
    companyOptions(user, locale),
    departmentOptions(user, locale),
    staffOptions(user.companyId ? { companyId: user.companyId } : {}),
  ]);
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("new")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("newIntro")}</p>
      </div>
      <RequisitionForm
        initial={{ titleAr: "", titleEn: "", companyId: companies[0]?.id ?? "", departmentId: "", hiringManagerId: user.id, location: "", otherLocations: [], employmentType: "FULL_TIME", workplaceType: "ONSITE", openings: "1", salaryMin: "", salaryMax: "", reason: "NEW", justification: "", neededBy: "" }}
        companies={companies}
        departments={departments}
        staff={staff}
        today={utcToZonedLocal(new Date()).slice(0, 10)}
      />
    </div>
  );
}
