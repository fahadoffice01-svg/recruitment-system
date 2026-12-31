import "server-only";
import { getTranslations } from "next-intl/server";
import { cityName, cityNames } from "@/lib/cities";
import { logActivity } from "@/lib/activity";
import { candidateWhere, type CandidateFilter } from "@/lib/candidate-filter";
import { companyOptions } from "@/lib/companies";
import { loadSla } from "@/lib/company-settings";
import type { CurrentUser } from "@/lib/dal";
import { db } from "@/lib/db";
import { zipEntries, type ZipEntry } from "@/lib/export-file";
import { allowHit } from "@/lib/rate-limit";
import { getReport, type Period } from "@/lib/reports";
import { can } from "@/lib/roles";
import { zonedDay } from "@/lib/zoned-time";
import { xlsxEntries, type Cell, type Sheet } from "@/lib/xlsx";

const BATCH = 500;
const PER_HOUR = 20;
type Locale = "ar" | "en";

const mayExport = (user: CurrentUser) => allowHit(`list-export:${user.id}`, PER_HOUR, 60 * 60 * 1000);

/** ملف المرشحين كما تعرضهم الصفحة. null لمن ليست له الصلاحية */
export async function exportCandidates(user: CurrentUser, filter: CandidateFilter, contact: boolean, locale: Locale): Promise<ZipEntry[] | "limit" | "broad" | null> {
  if (!can(user, "candidates.export")) return null;
  if (!mayExport(user)) return "limit";
  const now = new Date();
  const { where, broad } = await candidateWhere(user, filter, now, await loadSla(now));
  // ملف ناقص أسوأ من عدم التصدير
  if (broad) return "broad";
  const [t, tEnums, companies, count] = await Promise.all([
    getTranslations({ locale, namespace: "Exports" }),
    getTranslations({ locale, namespace: "Enums" }),
    companyOptions(user, locale),
    db.application.count({ where }),
  ]);
  // يُسجل قبل الإرسال. نص البحث قد يكون اسم شخص، فيُذكر أنه استُخدم دون نصه
  const { q, ...used } = filter;
  await logActivity({ actorId: user.id, action: "candidates.exported", entityType: "Export", entityId: user.id, metadata: { count, contact, search: !!q, ...Object.fromEntries(Object.entries(used).filter(([, v]) => v)) } });

  const ar = locale === "ar";
  const pick = (row: { nameAr: string; nameEn: string } | null | undefined) => (row ? (ar ? row.nameAr : row.nameEn) : null);
  const load = (after?: { submittedAt: Date; id: string }) =>
    db.application.findMany({
      // متابعة بالتاريخ والمعرّف لا برقم الصفحة، فلا يسقط صف إن وصل طلب أو حُذف أثناء التصدير
      where: after ? { AND: [where, { OR: [{ submittedAt: { lt: after.submittedAt } }, { submittedAt: after.submittedAt, id: { lt: after.id } }] }] } : where,
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      take: BATCH,
      select: {
        id: true, status: true, rating: true, score: true, source: true, submittedAt: true, cities: true,
        job: { select: { titleAr: true, titleEn: true, company: { select: { nameAr: true, nameEn: true } }, department: { select: { nameAr: true, nameEn: true } } } },
        stage: { select: { nameAr: true, nameEn: true } },
        profile: { select: { city: true, yearsOfExperience: true, phone: contact, user: { select: { name: true, email: contact } } } },
        tags: { select: { tag: { select: { name: true } } } },
      },
    });
  type Row = Awaited<ReturnType<typeof load>>[number];

  const columns: { title: string; width: number; value: (r: Row) => Cell }[] = [
    { title: t("name"), width: 26, value: (r) => r.profile.user.name },
    ...(contact
      ? [
          { title: t("email"), width: 30, value: (r: Row) => r.profile.user.email },
          { title: t("phone"), width: 18, value: (r: Row) => r.profile.phone },
        ]
      : []),
    { title: t("job"), width: 30, value: (r) => (ar ? r.job.titleAr : r.job.titleEn) },
    ...(companies.length > 1 ? [{ title: t("company"), width: 24, value: (r: Row) => pick(r.job.company) }] : []),
    { title: t("department"), width: 20, value: (r) => pick(r.job.department) },
    { title: t("status"), width: 14, value: (r) => tEnums(`ApplicationStatus.${r.status}`) },
    // آخر مرحلة وصلها، ولو أُغلق طلبه
    { title: t("stage"), width: 20, value: (r) => pick(r.stage) },
    { title: t("rating"), width: 10, value: (r) => r.rating },
    // النقاط تُقارن داخل الوظيفة نفسها فقط
    ...(filter.job ? [{ title: t("score"), width: 10, value: (r: Row) => r.score }] : []),
    { title: t("city"), width: 16, value: (r) => cityName(r.profile.city, locale) },
    { title: t("acceptedCities"), width: 24, value: (r) => cityNames(r.cities, locale) || null },
    { title: t("experience"), width: 14, value: (r) => r.profile.yearsOfExperience },
    { title: t("source"), width: 16, value: (r) => (!r.source || r.source === "careers" ? t("careers") : r.source) },
    { title: t("tags"), width: 24, value: (r) => r.tags.map((x) => x.tag.name).join(ar ? "، " : ", ") },
    { title: t("submitted"), width: 14, value: (r) => ({ day: zonedDay(r.submittedAt) }) },
  ];
  async function* rows() {
    let batch = await load();
    while (batch.length) {
      yield batch.map((r) => columns.map((c) => c.value(r)));
      if (batch.length < BATCH) return;
      batch = await load(batch.at(-1));
    }
  }
  return xlsxEntries([{ name: t("candidates"), columns, rows: rows() }], ar);
}

/** أرقام صفحة التقارير نفسها، بلا أسماء متقدمين */
export async function exportReport(user: CurrentUser, period: Period, company: string | null, locale: Locale): Promise<ZipEntry[] | "limit" | null> {
  if (!can(user, "reports.view")) return null;
  if (!mayExport(user)) return "limit";
  const companies = await companyOptions(user, locale);
  const companyId = companies.find((c) => c.id === company)?.id ?? user.companyId;
  const [t, tx, tJobs, report] = await Promise.all([getTranslations({ locale, namespace: "Reports" }), getTranslations({ locale, namespace: "Exports" }), getTranslations({ locale, namespace: "Jobs" }), getReport({ companyId }, period)]);
  await logActivity({ actorId: user.id, action: "report.exported", entityType: "Export", entityId: user.id, metadata: { period, ...(companyId ? { companyId } : {}) } });

  const ar = locale === "ar";
  const { totals, funnel } = report;
  const counts = (first: string, rows: { total: number; active: number; hired: number; rejected: number; names: Cell[] }[], extra: string[] = []) => ({
    columns: [{ title: first, width: 34 }, ...extra.map((title) => ({ title, width: 24 })), ...[t("applications"), t("active"), t("hired"), t("rejected")].map((title) => ({ title, width: 12 }))],
    rows: rows.map((r) => [...r.names, r.total, r.active, r.hired, r.rejected]),
  });
  const several = companies.length > 1;
  const sheets: Sheet[] = [
    {
      name: tx("summary"),
      columns: [{ title: tx("metric"), width: 34 }, { title: t("count"), width: 16 }],
      rows: [
        [t("period"), t(`periods.${period}`)],
        ...(several ? [[t("company"), companies.find((c) => c.id === companyId)?.name ?? t("allCompanies")]] : []),
        [t("openJobs"), totals.openJobs],
        [t("active"), totals.active],
        [tx("avgDaysToHire"), totals.avgDaysToHire],
        ...(["applied", "screened", "interviewed", "offered", "hired"] as const).map((k) => [t(`funnelSteps.${k}`), funnel[k]]),
      ],
    },
    { name: t("byJob"), ...counts(t("job"), report.jobs.map((j) => ({ ...j, names: [ar ? j.titleAr : j.titleEn] }))) },
    {
      name: t("byDepartment"),
      ...counts(
        t("department"),
        report.departments.map((d) => ({ ...d, names: [d.id ? (ar ? d.nameAr : d.nameEn) : t("noDepartment"), d.sector, ...(several ? [d.company && (ar ? d.company.nameAr : d.company.nameEn)] : [])] })),
        [t("sector"), ...(several ? [t("company")] : [])],
      ),
    },
    ...(report.sectors.length ? [{ name: t("bySector"), ...counts(t("sector"), report.sectors.map((s) => ({ ...s, names: [s.id || t("noSector")] }))) }] : []),
    ...(report.closings.length
      ? [{
          name: t("closings"),
          columns: [{ title: t("job"), width: 34 }, { title: t("closeReason"), width: 24 }, { title: t("hired"), width: 12 }, { title: tx("openings"), width: 12 }, { title: t("closedAt"), width: 14 }],
          rows: report.closings.map((c): Cell[] => [ar ? c.job.titleAr : c.job.titleEn, tJobs(`closeReasons.${c.reason ?? "unknown"}`), c.hired, c.job.openings, { day: zonedDay(c.closedAt) }]),
        }]
      : []),
    { name: t("sources"), columns: [{ title: tx("source"), width: 24 }, { title: t("count"), width: 12 }], rows: report.sources.map((s) => [s.source === "careers" ? t("directSource") : s.source, s.count]) },
  ];
  return xlsxEntries(sheets, ar);
}

export function xlsxResponse(name: string, entries: ZipEntry[]): Response {
  const chunks = zipEntries(entries);
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        // خطأ في الوسط يُفشل التنزيل، فلا يصل ملف ناقص كأنه كامل
        console.error("[export] failed", name, error);
        controller.error(error);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}-${zonedDay(new Date())}.xlsx"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
