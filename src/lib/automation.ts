import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { RULE_KEYS, isRuleKey, ruleConfig, type RuleConfig, type RuleKey } from "@/lib/automation-rules";
import { notifyJobClosed, notifyLowApplications } from "@/lib/notify";
import { inTransaction } from "@/lib/transaction";
import type { Prisma } from "@/generated/prisma/client";

/** وظيفة ينطبق عليها شرط القاعدة الآن. version يكشف أي تعديل على الوظيفة بين الفحص والتنفيذ */
type Match = { jobId: string; dedupeKey: string; version: Date };

/** ما ينطبق عليه شرط القاعدة، لكل الوظائف أو لوظيفة واحدة */
export async function findMatches(key: RuleKey, params: RuleConfig["params"], now = new Date(), jobId?: string): Promise<Match[]> {
  const match = (id: string, version: Date, cause: string): Match => ({ jobId: id, version, dedupeKey: `${key}:${id}:${cause}` });
  const base = { status: "PUBLISHED", ...(jobId ? { id: jobId } : {}) } satisfies Prisma.JobWhereInput;

  if (key === "job_expired") {
    const jobs = await db.job.findMany({ where: { ...base, closesAt: { lt: now } }, select: { id: true, updatedAt: true, closesAt: true } });
    return jobs.map((j) => match(j.id, j.updatedAt, j.closesAt!.toISOString()));
  }
  if (key === "job_filled") {
    const jobs = await db.job.findMany({
      where: { ...base, openings: { not: null } },
      select: { id: true, updatedAt: true, openings: true, _count: { select: { applications: { where: { status: "HIRED" } } } } },
    });
    // إعادة نشر وظيفة مكتملة لا تُغلقها من جديد إلا بعد تعيين آخر
    return jobs.filter((j) => j._count.applications >= j.openings!).map((j) => match(j.id, j.updatedAt, `${j.openings}/${j._count.applications}`));
  }
  const jobs = await db.job.findMany({
    where: { ...base, closesAt: { gte: now, lt: new Date(now.getTime() + params.days * 86_400_000) } },
    select: { id: true, updatedAt: true, closesAt: true, _count: { select: { applications: true } } },
  });
  return jobs.filter((j) => j._count.applications < params.minApplications).map((j) => match(j.id, j.updatedAt, j.closesAt!.toISOString()));
}

export async function loadRules(): Promise<Record<RuleKey, RuleConfig>> {
  const saved = new Map((await db.automationRule.findMany()).map((r) => [r.key, r]));
  return Object.fromEntries(RULE_KEYS.map((key) => [key, ruleConfig(key, saved.get(key))])) as Record<RuleKey, RuleConfig>;
}

export async function isAutomationPaused() {
  return (await db.automationControl.findUnique({ where: { id: 1 } }))?.paused ?? false;
}

/** نشر الوظائف المعتمدة التي حان موعدها */
async function publishDue(now: Date) {
  const due = await db.job.findMany({
    where: { status: "SCHEDULED", OR: [{ publishAt: null }, { publishAt: { lte: now } }] },
    select: { id: true, updatedAt: true, publishedAt: true },
  });
  let published = 0;
  for (const job of due) {
    const claimed = await db.job.updateMany({
      where: { id: job.id, status: "SCHEDULED", updatedAt: job.updatedAt },
      data: { status: "PUBLISHED", publishedAt: job.publishedAt ?? now },
    });
    if (claimed.count !== 1) continue;
    published += 1;
    await db.automationRun.create({
      data: { ruleKey: "job_publish", jobId: job.id, dedupeKey: `job_publish:${job.id}:${now.toISOString()}`, status: "DONE", runAt: now, finishedAt: now },
    });
    await logActivity({ actorId: null, action: "job.auto_published", entityType: "Job", entityId: job.id, metadata: { rule: "job_publish" } });
  }
  return published;
}

/**
 * دورة واحدة للأتمتة: نشر ما حان موعده، ثم تسجيل ما ينطبق عليه شرط كل قاعدة، ثم تنفيذ ما حان وقته.
 * آمنة عند التشغيل المتزامن أو المتكرر: dedupeKey يمنع تسجيل الإجراء مرتين، والتنفيذ يحجز الصف أولًا.
 */
export async function runAutomations(now = new Date()): Promise<{ paused: boolean; done: number }> {
  if (await isAutomationPaused()) return { paused: true, done: 0 };
  let done = await publishDue(now);

  const rules = await loadRules();
  for (const key of RULE_KEYS) {
    const { mode, params } = rules[key];
    const pending = await db.automationRun.findMany({ where: { ruleKey: key, status: { in: ["SUGGESTED", "SCHEDULED"] } }, select: { id: true, dedupeKey: true, status: true } });
    const matches = mode === "OFF" ? [] : await findMatches(key, params, now);
    const status = mode === "SUGGEST" ? ("SUGGESTED" as const) : ("SCHEDULED" as const);
    // ما لم يعد شرطه قائمًا (مُدّد الموعد) أو سُجل بوضع سابق يُحذف، فيُسجل من جديد إن كان قائمًا
    const current = new Set(matches.map((m) => m.dedupeKey));
    const stale = pending.filter((p) => !current.has(p.dedupeKey) || p.status !== status).map((p) => p.id);
    if (stale.length) await db.automationRun.deleteMany({ where: { id: { in: stale }, status: { in: ["SUGGESTED", "SCHEDULED"] } } });
    if (!matches.length) continue;
    await db.automationRun.createMany({
      data: matches.map((m) => ({
        ruleKey: key,
        jobId: m.jobId,
        dedupeKey: m.dedupeKey,
        status,
        runAt: mode === "DELAYED" ? new Date(now.getTime() + params.delayHours * 3_600_000) : now,
      })),
      skipDuplicates: true,
    });
  }

  const due = await db.automationRun.findMany({ where: { status: "SCHEDULED", runAt: { lte: now } }, select: { id: true }, orderBy: { runAt: "asc" } });
  for (const { id } of due) if (await executeRun(id, null, now)) done += 1;
  return { paused: false, done };
}

/** تنفيذ إجراء مسجل: تلقائيًا (actorId فارغ) أو بضغطة موظف. يعيد false إن لم يعد الإجراء صالحًا */
export async function executeRun(id: string, actorId: string | null, now = new Date()): Promise<boolean> {
  const run = await db.automationRun.findUnique({ where: { id } });
  if (!run || !isRuleKey(run.ruleKey)) return false;
  const key = run.ruleKey;
  const config = (await loadRules())[key];
  // قد يكون الوضع تغيّر بعد بدء الدورة
  if (!actorId && (config.mode === "OFF" || config.mode === "SUGGEST")) return false;
  const match = (await findMatches(key, config.params, now, run.jobId)).find((m) => m.dedupeKey === run.dedupeKey);
  if (!match) return false;

  const closes = key !== "job_low_applications";
  const ok = await inTransaction(async (tx) => {
    const claimed = await tx.automationRun.updateMany({
      where: { id, status: actorId ? { in: ["SUGGESTED", "SCHEDULED"] } : "SCHEDULED" },
      data: { status: "DONE", finishedAt: now, decidedById: actorId },
    });
    if (claimed.count !== 1) return false;
    if (!closes) return true;
    // شرط النسخة يحمي تعديلًا وصل بعد الفحص، مثل تمديد موعد الإغلاق
    const closed = await tx.job.updateMany({ where: { id: run.jobId, status: "PUBLISHED", updatedAt: match.version }, data: { status: "CLOSED" } });
    return closed.count === 1;
  });
  if (!ok) return false;

  await logActivity({ actorId, action: closes ? "job.auto_closed" : "job.low_applications", entityType: "Job", entityId: run.jobId, metadata: { rule: key, runId: id } });
  if (closes) await notifyJobClosed(run.jobId, key === "job_filled" ? "filled" : "expired", actorId);
  else await notifyLowApplications(run.jobId);
  return true;
}
