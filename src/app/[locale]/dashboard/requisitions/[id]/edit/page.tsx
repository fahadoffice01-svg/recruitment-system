import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { RequisitionForm } from "@/components/requisition-form";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { departmentOptions, staffOptions } from "@/lib/job-admin";
import { utcToZonedLocal } from "@/lib/pipeline";
import { requisitionScope } from "@/lib/requisitions";
import { STAFF_ROLES } from "@/lib/roles";

/** تعديل طلب رُفض أو سُحب: لصاحبه فقط */
export default async function EditRequisitionPage({ params }: PageProps<"/[locale]/dashboard/requisitions/[id]/edit">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  const { id } = await params;
  await connection();
  const job = await db.job.findFirst({
    where: { AND: [requisitionScope(user), { id, status: "REQUESTED", createdById: user.id, approvals: { none: { status: "PENDING" } } }] },
    include: { requisition: true },
  });
  if (!job?.requisition) notFound();
  const { requisition } = job;
  const [t, companies, departments, staff] = await Promise.all([
    getTranslations("Requisitions"),
    companyOptions(user, locale),
    departmentOptions(user, locale),
    staffOptions(user.companyId ? { companyId: user.companyId } : {}),
  ]);
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("edit")}</h1>
      <RequisitionForm
        key={requisition.updatedAt.toISOString()}
        initial={{
          jobId: job.id,
          version: requisition.updatedAt.toISOString(),
          titleAr: job.titleAr,
          titleEn: job.titleEn,
          companyId: job.companyId,
          departmentId: job.departmentId ?? "",
          hiringManagerId: job.hiringManagerId ?? user.id,
          location: job.location,
          otherLocations: job.otherLocations,
          employmentType: job.employmentType,
          workplaceType: job.workplaceType,
          openings: job.openings?.toString() ?? "1",
          salaryMin: job.salaryMin?.toString() ?? "",
          salaryMax: job.salaryMax?.toString() ?? "",
          reason: requisition.reason,
          justification: requisition.justification,
          neededBy: requisition.neededBy.toISOString().slice(0, 10),
        }}
        companies={companies}
        departments={departments}
        staff={staff}
        today={utcToZonedLocal(new Date()).slice(0, 10)}
      />
    </div>
  );
}
