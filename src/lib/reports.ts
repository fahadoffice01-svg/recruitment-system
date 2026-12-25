import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import { applicationScope, jobScope } from "@/lib/scope";

export const PERIODS = { "30": 30, "90": 90, "365": 365, all: null } as const;
export type Period = keyof typeof PERIODS;

const DAY = 24 * 3600 * 1000;

/** أرقام لوحة التقارير لفترة معينة (حسب تاريخ التقديم)، ضمن نطاق الموظف أو الشركة التي اختارها */
export async function getReport(user: Pick<CurrentUser, "companyId">, period: Period, now = new Date()) {
  const days = PERIODS[period];
  const since = days ? new Date(now.getTime() - days * DAY) : null;
  const where = { ...applicationScope(user), ...(since ? { submittedAt: { gte: since } } : {}) };

  const [apps, openJobs, hiredLogs] = await Promise.all([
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
            stages: { where: { kind: "INTERVIEW" }, orderBy: { order: "asc" }, take: 1, select: { order: true } },
          },
        },
      },
    }),
    db.job.count({ where: { status: "PUBLISHED", ...jobScope(user) } }),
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

  const byJob = new Map<string, { titleAr: string; titleEn: string; total: number; active: number; hired: number; rejected: number }>();
  for (const a of apps) {
    const row = byJob.get(a.jobId) ?? { titleAr: a.job.titleAr, titleEn: a.job.titleEn, total: 0, active: 0, hired: 0, rejected: 0 };
    row.total++;
    if (a.status === "ACTIVE") row.active++;
    if (a.status === "HIRED") row.hired++;
    if (a.status === "REJECTED") row.rejected++;
    byJob.set(a.jobId, row);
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
    jobs: [...byJob.entries()].map(([id, r]) => ({ id, ...r })).sort((a, b) => b.total - a.total),
    sources: [...bySource.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
  };
}
