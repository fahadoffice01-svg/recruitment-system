import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { AUTOMATION_RULES, RULE_KEYS, isRuleKey, ruleConfig, type RuleConfig, type RuleKey } from "@/lib/automation-rules";
import { notifyApprovalStep, notifyJobClosed, notifyLowApplications, notifyReviewsOverdue } from "@/lib/notify";
import { inTransaction } from "@/lib/transaction";
import type { Prisma } from "@/generated/prisma/client";

/** وظيفة ينطبق عليها شرط القاعدة الآن. version يكشف أي تعديل على الوظيفة بين الفحص والتنفيذ */
type Match = { jobId: string; dedupeKey: string; version?: Date; step?: { id: string; requestId: string; escalate: boolean; escalateTo: string | null } };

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
  if (key === "review_overdue") {
    const jobs = await db.job.findMany({
      where: {
        ...(jobId ? { id: jobId } : {}),
        hiringManager: { isActive: true },
        applications: { some: { status: "ACTIVE", managerReviews: { some: { status: "PENDING", createdAt: { lte: new Date(now.getTime() - params.remindHours * 3_600_000) } } } } },
      },
      select: {
        id: true,
        updatedAt: true,
        hiringManagerId: true,
        automations: { where: { ruleKey: key, status: "DONE" }, orderBy: { finishedAt: "desc" }, take: 1, select: { id: true, finishedAt: true, dedupeKey: true } },
      },
    });
    // تذكير واحد لكل وظيفة مهما كان عدد المرشحين، ثم واحد كل 24 ساعة. المدير الجديد يبدأ حسابه من أوله
    return jobs.flatMap((j) => {
      const last = j.automations.find((r) => r.dedupeKey.includes(`:${j.hiringManagerId}:`));
      if (last && last.finishedAt! > new Date(now.getTime() - 86_400_000)) return [];
      return match(j.id, j.updatedAt, `${j.hiringManagerId}:${last?.id ?? "first"}`);
    });
  }
  if (key === "approval_overdue") {
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
    const subject = { select: { jobId: true } } as const;
    const steps = await db.approvalStep.findMany({
      where: {
        status: "PENDING",
        activatedAt: { lte: hoursAgo(Math.min(params.remindHours, params.escalateHours)) },
        request: {
          status: "PENDING",
          OR: [
            { kind: "JOB", ...(jobId ? { jobId } : {}) },
            { kind: "OFFER", application: { status: "ACTIVE", ...(jobId ? { jobId } : {}) } },
          ],
        },
      },
      select: {
        id: true,
        activatedAt: true,
        escalatedAt: true,
        approver: { select: { manager: { select: { id: true, isActive: true } } } },
        request: { select: { id: true, jobId: true, submitterIds: true, application: subject } },
      },
    });
    return steps.flatMap((s) => {
      const escalate = s.activatedAt! <= hoursAgo(params.escalateHours);
      if (escalate && s.escalatedAt) return [];
      const manager = s.approver?.manager;
      // بلا مدير صالح يصل التصعيد إلى مدراء النظام
      const escalateTo = manager?.isActive && !s.request.submitterIds.includes(manager.id) ? manager.id : null;
      return {
        jobId: (s.request.jobId ?? s.request.application?.jobId)!,
        dedupeKey: `${key}:${s.id}:${escalate ? "escalate" : "remind"}`,
        step: { id: s.id, requestId: s.request.id, escalate, escalateTo },
      };
    });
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

  const { action } = AUTOMATION_RULES[key];
  const step = match.step;
  const ok = await inTransaction(async (tx) => {
    const claimed = await tx.automationRun.updateMany({
      where: { id, status: actorId ? { in: ["SUGGESTED", "SCHEDULED"] } : "SCHEDULED" },
      data: { status: "DONE", finishedAt: now, decidedById: actorId },
    });
    if (claimed.count !== 1) return false;
    if (action === "chase_approval") {
      if (!step?.escalate) return true;
      const escalated = await tx.approvalStep.updateMany({
        where: { id: step.id, status: "PENDING", escalatedAt: null },
        data: { escalatedAt: now, escalatedToId: step.escalateTo },
      });
      return escalated.count === 1;
    }
    if (action !== "close_job") return true;
    // شرط النسخة يحمي تعديلًا وصل بعد الفحص، مثل تمديد موعد الإغلاق
    const closed = await tx.job.updateMany({ where: { id: run.jobId, status: "PUBLISHED", updatedAt: match.version }, data: { status: "CLOSED" } });
    return closed.count === 1;
  });
  if (!ok) return false;

  const logged = { close_job: "job.auto_closed", alert_low_applications: "job.low_applications", chase_reviews: "review.reminded", chase_approval: step?.escalate ? "approval.escalated" : "approval.reminded" }[action];
  await logActivity({ actorId, action: logged, entityType: "Job", entityId: run.jobId, metadata: { rule: key, runId: id } });
  if (action === "close_job") await notifyJobClosed(run.jobId, key === "job_filled" ? "filled" : "expired", actorId);
  else if (action === "alert_low_applications") await notifyLowApplications(run.jobId);
  else if (action === "chase_reviews") await notifyReviewsOverdue(run.jobId);
  else if (step) await notifyApprovalStep(step.requestId, step.escalate ? "escalated" : "reminder");
  return true;
}
