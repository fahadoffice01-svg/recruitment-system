import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import { stored } from "@/lib/job-tally";
import { applicationScope, jobScope } from "@/lib/scope";

export const PERIODS = { "30": 30, "90": 90, "365": 365, all: null } as const;
export type Period = keyof typeof PERIODS;
/** الفترة من الرابط، وما ليس في القائمة يعني 90 يومًا */
export const periodOf = (value: unknown): Period => (typeof value === "string" && Object.hasOwn(PERIODS, value) ? (value as Period) : "90");

/** أحدث الوظائف المغلقة في لوحة التقارير */
const CLOSINGS = 15;
const DAY = 24 * 3600 * 1000;

type Counts = { total: number; active: number; hired: number; rejected: number };

function count<T extends object>(rows: Map<string, Counts & T>, id: string, info: T, status: string) {
  const row = rows.get(id) ?? { ...info, total: 0, active: 0, hired: 0, rejected: 0 };
  row.total++;
  if (status === "ACTIVE") row.active++;
  if (status === "HIRED") row.hired++;
  if (status === "REJECTED") row.rejected++;
  rows.set(id, row);
}

const ranked = <T extends Counts>(rows: Map<string, T>) => [...rows.entries()].map(([id, r]) => ({ id, ...r })).sort((a, b) => b.total - a.total);

/** أرقام لوحة التقارير لفترة معينة (حسب تاريخ التقديم)، ضمن نطاق الموظف أو الشركة التي اختارها */
export async function getReport(user: Pick<CurrentUser, "companyId">, period: Period, now = new Date()) {
  const days = PERIODS[period];
  const since = days ? new Date(now.getTime() - days * DAY) : null;
  const where = { ...applicationScope(user), ...(since ? { submittedAt: { gte: since } } : {}) };

  const [apps, openJobs, closings, hiredLogs] = await Promise.all([
    db.application.findMany({
      where,
      select: {
        id: true,
        jobId: true,
        status: true,
        rejectionReason: true,
        source: true,
        submittedAt: true,
        stage: { select: { kind: true, order: true } },
        offer: { select: { status: true } },
        _count: { select: { interviews: true } },
        job: {
          select: {
            titleAr: true,
            titleEn: true,
            department: { select: { id: true, nameAr: true, nameEn: true, sector: true, company: { select: { nameAr: true, nameEn: true } } } },
            stages: { where: { kind: "INTERVIEW" }, orderBy: { order: "asc" }, take: 1, select: { order: true } },
          },
        },
      },
    }),
    db.job.count({ where: { status: "PUBLISHED", ...jobScope(user) } }),
    db.jobClosing.findMany({
      where: { ...(since ? { closedAt: { gte: since } } : {}), job: jobScope(user) },
      orderBy: { closedAt: "desc" },
      take: CLOSINGS,
      select: { jobId: true, reason: true, closedAt: true, job: { select: { titleAr: true, titleEn: true, openings: true, archive: { select: { tally: true } }, _count: { select: { applications: { where: { status: "HIRED" } } } } } } },
    }),
    // وقت التعيين من سجل النشاط: قبول العرض أو النقل إلى مرحلة التعيين
    db.activityLog.findMany({
      where: { action: { in: ["offer.accepted", "application.hired"] }, entityType: "Application" },
      select: { entityId: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const hiredAt = new Map<string, Date>();
  for (const log of hiredLogs) if (!hiredAt.has(log.entityId)) hiredAt.set(log.entityId, log.createdAt);

  const reachedInterview = (a: (typeof apps)[number]) =>
    a._count.interviews > 0 ||
    // قد تأتي مرحلة مراجعة بعد المقابلات، فنقارن بالترتيب لا بالنوع
    (a.stage?.order ?? -1) >= (a.job.stages[0]?.order ?? Infinity) ||
    ["OFFER", "HIRED"].includes(a.stage?.kind ?? "") ||
    a.status === "HIRED";
  const reachedOffer = (a: (typeof apps)[number]) =>
    (!!a.offer && a.offer.status !== "DRAFT") || a.stage?.kind === "OFFER" || a.status === "HIRED";

  const hired = apps.filter((a) => a.status === "HIRED");
  const hireDays = hired
    .map((a) => hiredAt.get(a.id))
    .map((d, i) => (d ? (d.getTime() - hired[i].submittedAt.getTime()) / DAY : null))
    .filter((d): d is number => d !== null && d >= 0);

  const funnel = {
    applied: apps.length,
    // الطلبات التي اجتازت الاستبعاد التلقائي
    screened: apps.filter((a) => a.rejectionReason !== "knockout").length,
    interviewed: apps.filter(reachedInterview).length,
    offered: apps.filter(reachedOffer).length,
    hired: hired.length,
  };

  const byJob = new Map<string, Counts & { titleAr: string; titleEn: string }>();
  const byDepartment = new Map<string, Counts & { nameAr: string; nameEn: string; sector: string | null; company: { nameAr: string; nameEn: string } | null }>();
  const bySector = new Map<string, Counts>();
  for (const a of apps) {
    const { titleAr, titleEn, department } = a.job;
    count(byJob, a.jobId, { titleAr, titleEn }, a.status);
    count(byDepartment, department?.id ?? "", { nameAr: department?.nameAr ?? "", nameEn: department?.nameEn ?? "", sector: department?.sector ?? null, company: department?.company ?? null }, a.status);
    // ما لا قطاع له يُجمع في صف واحد
    count(bySector, department?.sector ?? "", {}, a.status);
  }

  const bySource = new Map<string, number>();
  for (const a of apps) bySource.set(a.source ?? "careers", (bySource.get(a.source ?? "careers") ?? 0) + 1);

  return {
    totals: {
      applications: apps.length,
      active: apps.filter((a) => a.status === "ACTIVE").length,
      hired: hired.length,
      openJobs,
      avgDaysToHire: hireDays.length ? Math.round((hireDays.reduce((s, d) => s + d, 0) / hireDays.length) * 10) / 10 : null,
    },
    funnel,
    closings: closings.map((c) => ({ ...c, hired: c.job._count.applications + (stored(c.job.archive?.tally)[0]?.hired ?? 0) })),
    jobs: ranked(byJob),
    departments: ranked(byDepartment),
    // بلا قطاعات مسجلة لا فائدة من الجدول
    sectors: [...bySector.keys()].some(Boolean) ? ranked(bySector) : [],
    sources: [...bySource.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
  };
}
