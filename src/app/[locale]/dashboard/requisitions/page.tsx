import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { buttonClass } from "@/components/ui";
import { StatusBadge } from "@/components/ui-extra";
import { Link } from "@/i18n/navigation";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { requisitionState } from "@/lib/job-terms";
import { requisitionScope } from "@/lib/requisitions";
import { STAFF_ROLES } from "@/lib/roles";

/** طلبات الاحتياج: طلباتي، ولفريق التوظيف طلبات نطاقه كلها */
export default async function RequisitionsPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  await connection();
  const [t, tJobs, format, companies, rows] = await Promise.all([
    getTranslations("Requisitions"),
    getTranslations("Jobs"),
    getFormatter(),
    companyOptions(user, locale),
    db.job.findMany({
      where: requisitionScope(user),
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true, titleAr: true, titleEn: true, status: true, openings: true, createdAt: true,
        company: { select: { nameAr: true, nameEn: true } },
        department: { select: { nameAr: true, nameEn: true } },
        createdBy: { select: { name: true, email: true } },
        requisition: { select: { neededBy: true } },
        approvals: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true } },
        _count: { select: { applications: { where: { status: "HIRED" } } } },
      },
    }),
  ]);
  const name = (r: { nameAr: string; nameEn: string }) => (locale === "ar" ? r.nameAr : r.nameEn);
  const head = [t("role"), ...(companies.length > 1 ? [tJobs("company")] : []), tJobs("department"), t("requestedBy"), t("neededBy"), t("hired"), tJobs("colStatus")];
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <Link href="/dashboard/requisitions/new" className={buttonClass}>{t("new")}</Link>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-400">
              <tr>{head.map((h) => <th key={h} className="px-4 py-3 text-start font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((job) => {
                const state = requisitionState(job.status, job.approvals[0]?.status);
                return (
                  <tr key={job.id} data-requisition={job.id} className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-4 py-3"><Link href={`/dashboard/requisitions/${job.id}`} className="font-medium hover:underline">{locale === "ar" ? job.titleAr : job.titleEn}</Link></td>
                    {companies.length > 1 ? <td className="px-4 py-3">{name(job.company)}</td> : null}
                    <td className="px-4 py-3">{job.department ? name(job.department) : "-"}</td>
                    <td className="px-4 py-3">{job.createdBy?.name ?? job.createdBy?.email ?? "-"}</td>
                    <td className="px-4 py-3">{format.dateTime(job.requisition!.neededBy, { dateStyle: "medium", timeZone: "UTC" })}</td>
                    <td className="px-4 py-3">{t("hiredOf", { hired: job._count.applications, openings: job.openings ?? "-" })}</td>
                    <td className="px-4 py-3"><StatusBadge status={state} label={t(`states.${state}`)} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
