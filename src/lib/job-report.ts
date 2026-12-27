import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import { TALLY_ACTIONS, averageDays, daysBetween, mergeTallies, slowestStage, stored, tallyOf, type Tally, type TallyEvent } from "@/lib/job-tally";
import { notifyJobReport } from "@/lib/notify";
import { JOB_VIEWERS, OFFER_VIEWERS, allows } from "@/lib/roles";
import { companyJobs, jobScope } from "@/lib/scope";
import type { Prisma } from "@/generated/prisma/client";
import type { ClosureReason } from "@/generated/prisma/enums";

type Tx = Prisma.TransactionClient;

/** يُسجَّل مع نقل الوظيفة إلى CLOSED في المعاملة نفسها */
export async function recordClosing(tx: Tx, jobId: string, closing: { reason: ClosureReason; note?: string | null; closedById: string | null }) {
  const data = { reason: closing.reason, note: closing.note || null, closedById: closing.closedById, closedAt: new Date(), reportedAt: null };
  await tx.jobClosing.upsert({ where: { jobId }, create: { jobId, ...data }, update: data });
}

/** تقارير الوظائف التي يراها الموظف: فريق التوظيف في نطاقه، والمدير المباشر، ومن قدّم طلب الاحتياج */
export function reportScope(user: CurrentUser): Prisma.JobWhereInput {
  if (allows(user, JOB_VIEWERS)) return jobScope(user);
  return { AND: [companyJobs(user), { NOT: { status: "REQUESTED" } }, { OR: [{ hiringManagerId: user.id }, { createdById: user.id, requisition: { isNot: null } }] }] };
}

/** مقابلة تمت: قُيّمت أو سُجلت مكتملة، أو مضى موعدها ولم تُلغَ */
const tookPlace = (now: Date): Prisma.InterviewWhereInput => ({ OR: [{ feedbacks: { some: {} } }, { status: "COMPLETED" }, { status: { in: ["SCHEDULED", "CONFIRMED"] }, scheduledAt: { lt: now } }] });

/** أعداد طلبات كل وظيفة. leaving وقت حذفها، فمن كان قيد النظر يُحسب منسحبًا */
async function tallies(where: Prisma.ApplicationWhereInput, client: Tx = db, leaving?: Date): Promise<Map<string, Tally[]>> {
  const apps = await client.application.findMany({
    where,
    select: {
      id: true, jobId: true, status: true, source: true, rejectionReason: true, submittedAt: true,
      offer: { select: { status: true, sentAt: true, respondedAt: true } },
      _count: { select: { interviews: { where: tookPlace(new Date()) } } },
    },
  });
  const byJob = new Map<string, Tally[]>();
  if (!apps.length) return byJob;
  const [logs, stages] = await Promise.all([
    client.activityLog.findMany({
      where: { entityType: "Application", entityId: { in: apps.map((a) => a.id) }, action: { in: TALLY_ACTIONS } },
      select: { entityId: true, action: true, createdAt: true, metadata: true },
    }),
    client.pipelineStage.findMany({ where: { jobId: { in: [...new Set(apps.map((a) => a.jobId))] } }, orderBy: { order: "asc" }, select: { id: true, jobId: true, kind: true } }),
  ]);
  const events = new Map<string, TallyEvent[]>();
  for (const { entityId, ...event } of logs) events.set(entityId, [...(events.get(entityId) ?? []), event]);
  for (const a of apps) {
    const own = stages.filter((s) => s.jobId === a.jobId);
    const history = events.get(a.id) ?? [];
    const left = leaving && a.status === "ACTIVE";
    if (left) history.push({ action: "application.withdrawn", createdAt: leaving, metadata: null });
    const tally = tallyOf(
      { ...a, status: left ? "WITHDRAWN" : a.status, interviewed: a._count.interviews > 0, events: history },
      { first: own[0]?.id ?? null, offer: own.find((s) => s.kind === "OFFER")?.id ?? null },
    );
    byJob.set(a.jobId, [...(byJob.get(a.jobId) ?? []), tally]);
  }
  return byJob;
}

/** قبل حذف طلبات: يقفلها ويحفظ أعدادها دون أصحابها، ويعيد معرّفاتها. الحذف في المعاملة نفسها */
export async function archiveApplications(tx: Tx, where: Prisma.ApplicationWhereInput): Promise<string[]> {
  const jobs = await tx.application.findMany({ where, distinct: ["jobId"], orderBy: { jobId: "asc" }, select: { jobId: true } });
  // صف الأرشيف يشير إلى الوظيفة، فيُنشأ قبل قفل الطلبات كترتيب تعديل الوظيفة: الوظيفة ثم طلباتها
  await tx.jobArchive.createMany({ data: jobs.map(({ jobId }) => ({ jobId, tally: {} })), skipDuplicates: true });
  const jobIds = jobs.map((j) => j.jobId);
  await tx.$queryRaw`SELECT "jobId" FROM "JobArchive" WHERE "jobId" = ANY(${jobIds}) ORDER BY "jobId" FOR UPDATE`;
  const found = await tx.application.findMany({ where: { AND: [where, { jobId: { in: jobIds } }] }, select: { id: true } });
  await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ANY(${found.map((a) => a.id)}) ORDER BY "id" FOR UPDATE`;
  // القراءة بعد القفل، فطلب أُعيد إلى المسار الآن لا يُحذف
  const ids = (await tx.application.findMany({ where: { AND: [where, { id: { in: found.map((a) => a.id) } }] }, select: { id: true } })).map((a) => a.id);
  const byJob = await tallies({ id: { in: ids } }, tx, new Date());
  for (const [jobId, list] of byJob) {
    const { tally } = await tx.jobArchive.findUniqueOrThrow({ where: { jobId } });
    await tx.jobArchive.update({ where: { jobId }, data: { tally: mergeTallies([...stored(tally), ...list]) } });
  }
  return ids;
}

/** تقرير وظيفة مغلقة: أعداد ومدد دون أسماء. يُحسب عند العرض، فيشمل من عُيّن بعد الإغلاق */
export async function getJobReport(user: CurrentUser, jobId: string) {
  const person = { select: { name: true, email: true } } as const;
  const job = await db.job.findFirst({
    where: { AND: [reportScope(user), { id: jobId, status: "CLOSED", closing: { isNot: null } }] },
    include: {
      company: true, department: true, hiringManager: person, recruiter: person, requisition: { select: { createdAt: true, approvedAt: true } },
      closing: { include: { closedBy: person } }, archive: true, stages: { where: { kind: { not: "HIRED" } }, orderBy: { order: "asc" }, select: { id: true, nameAr: true, nameEn: true } },
    },
  });
  if (!job?.closing) return null;
  const seesPay = allows(user, OFFER_VIEWERS);
  const [live, pay] = await Promise.all([
    tallies({ jobId }),
    seesPay ? db.offer.groupBy({ by: ["currency"], where: { status: "ACCEPTED", application: { jobId, status: "HIRED" } }, _avg: { salary: true } }) : [],
  ]);
  const tally = mergeTallies([...stored(job.archive?.tally), ...(live.get(jobId) ?? [])]);
  const stages = job.stages.map((s) => ({ ...s, count: tally.stages[s.id]?.n ?? 0, days: averageDays(tally.stages[s.id]) }));

  const day = (iso: string | null) => (iso ? new Date(iso) : null);
  const start = job.requisition?.createdAt ?? job.createdAt;
  const dates: [string, Date | null][] = [
    [job.requisition ? "requested" : "created", start],
    ["approved", job.requisition?.approvedAt ?? null],
    ["published", job.publishedAt],
    ["firstApplication", day(tally.firstAppliedAt)],
    ["lastHire", day(tally.lastHiredAt)],
    ["closed", job.closing.closedAt],
  ];
  const timeline = dates
    .flatMap(([key, date]) => (date ? [{ key, date, days: daysBetween(start, date) }] : []))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  return {
    job,
    closing: job.closing,
    tally,
    timeline,
    daysToHire: averageDays(tally.toHire),
    stages,
    slowest: slowestStage(stages),
    sources: Object.entries(tally.sources).map(([source, s]) => ({ source, ...s })).sort((a, b) => b.applications - a.applications),
    reasons: Object.entries(tally.reasons).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    pay: pay.map((p) => ({ currency: p.currency, average: Math.round(p._avg.salary ?? 0) })),
  };
}

const REPORT_AFTER_MS = 30 * 86_400_000;

/** يصل رابط التقرير مرة واحدة بعد انتهاء كل المرشحين، أو بعد 30 يومًا من الإغلاق إن بقي أحدهم */
export async function sendJobReports(now: Date) {
  const due = await db.jobClosing.findMany({
    where: {
      reportedAt: null,
      job: { status: "CLOSED" },
      OR: [{ job: { applications: { none: { status: "ACTIVE" } } } }, { closedAt: { lt: new Date(now.getTime() - REPORT_AFTER_MS) } }],
    },
    select: { jobId: true },
  });
  for (const { jobId } of due) {
    const { count } = await db.jobClosing.updateMany({ where: { jobId, reportedAt: null }, data: { reportedAt: now } });
    if (count !== 1) continue;
    // لم تدخل الرسالة قائمة الإرسال: تُعاد في الدورة التالية، ولا توقف بقية التقارير
    const queued = await notifyJobReport(jobId).catch((error) => {
      console.error("[report] not sent", jobId, error);
      return false;
    });
    if (!queued) await db.jobClosing.updateMany({ where: { jobId }, data: { reportedAt: null } });
  }
}
