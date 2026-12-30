import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { loadHolidays } from "@/lib/company-settings";
import { nextOpenStage, parseConditions } from "@/lib/custom-rules";
import { jobAlive } from "@/lib/jobs";
import { requestReviewIn } from "@/lib/manager-review";
import { moveIn } from "@/lib/move-applications";
import { notifyReviewsRequested, notifyRuleMatched } from "@/lib/notify";
import { missingMandatory } from "@/lib/requirement-rules";
import { overallScore } from "@/lib/scorecard";
import { workingDaysCutoff } from "@/lib/sla";
import { inTransaction } from "@/lib/transaction";
import type { CustomRule, Prisma } from "@/generated/prisma/client";

export const CUSTOM_RULE_KEY = "custom";
const PENDING = ["SUGGESTED", "SCHEDULED"] as const;

/** أقصى ما تنقله قاعدة تلقائية في الدورة الواحدة. التنبيه بلا حد حتى تجمعه رسالة واحدة */
const MAX_MOVES_PER_CYCLE = 100;

export const isCustomRuleLive = (rule: { active: boolean; archivedAt: Date | null }) => rule.active && !rule.archivedAt;

const applicationSelect = {
  id: true,
  jobId: true,
  stageEnteredAt: true,
  stage: { select: { id: true, order: true } },
  job: { select: { openings: true, stages: { select: { id: true, order: true, kind: true, requirements: { select: { id: true, mandatory: true } } } }, _count: { select: { applications: { where: { status: "HIRED" } } } } } },
  managerReviews: { where: { isLatest: true }, select: { id: true, decidedAt: true } },
  requirements: { select: { requirementId: true, status: true } },
  interviews: { where: { status: { notIn: ["CANCELLED", "NO_SHOW"] } }, orderBy: { scheduledAt: "asc" }, select: { id: true, scheduledAt: true, interviewers: { select: { userId: true } }, feedbacks: { select: { interviewerId: true, rating: true, recommendation: true, createdAt: true, scores: { select: { score: true, weight: true } } } } } },
} satisfies Prisma.ApplicationSelect;

export type CustomMatch = { applicationId: string; jobId: string; stageId: string; dedupeKey: string; next?: { id: string; order: number; kind: string } };

/**
 * الطلبات التي وقع لها حدث القاعدة وتنطبق عليها شروطها، ويمكن تنفيذ إجرائها الآن.
 * since فارغ يشمل ما سبق تفعيل القاعدة، كما في التجربة.
 */
export async function findCustomMatches(
  rule: Pick<CustomRule, "id" | "companyId" | "event" | "waitDays" | "conditions" | "action" | "tag" | "since">,
  now: Date,
  applicationId?: string,
  client: Prisma.TransactionClient = db,
): Promise<CustomMatch[]> {
  const c = parseConditions(rule.conditions);
  if (!c) return [];
  const { since } = rule;
  const after = since ? { gte: since } : {};
  const where: Prisma.ApplicationWhereInput[] = [
    {
      ...(applicationId ? { id: applicationId } : {}),
      status: "ACTIVE",
      job: jobAlive,
      ...(c.source ? { source: c.source } : {}),
      ...(c.minScore ? { score: { gte: c.minScore } } : {}),
      ...(c.minYears ? { profile: { yearsOfExperience: { gte: c.minYears } } } : {}),
      ...(c.departmentId ? { job: { ...jobAlive, departmentId: c.departmentId } } : {}),
      ...(c.stageKind ? { stage: { kind: c.stageKind } } : {}),
    },
  ];
  if (rule.companyId) where.push({ job: { companyId: rule.companyId } });
  if (rule.event === "APPLICATION_RECEIVED") where.push({ submittedAt: after, stage: { order: 0 } });
  if (rule.event === "STAGE_ENTERED") where.push({ stageEnteredAt: after, stage: { order: { gt: 0 } } });
  if (rule.event === "STAGE_WAITING") {
    const days = rule.waitDays ?? 1;
    // من تجاوز المدة قبل تفعيل القاعدة لا يُحسب
    const { perCompany } = await loadHolidays(client);
    where.push(perCompany((closed) => ({ stageEnteredAt: { lt: workingDaysCutoff(now, days, closed), ...(since ? { gte: workingDaysCutoff(since, days, closed) } : {}) } })));
  }
  if (rule.event === "REVIEW_ACCEPTED") where.push({ managerReviews: { some: { status: "ACCEPTED", isLatest: true, decidedAt: after } } });
  if (rule.event === "FEEDBACK_COMPLETE") where.push({ interviews: { some: { feedbacks: { some: { createdAt: after } } } } });

  // رأي ينتظر المدير أو ينتظر خطوة الفريق بعده لا تُلغيه قاعدة
  const unhandledReview = { isLatest: true, handledAt: null } satisfies Prisma.ManagerReviewWhereInput;
  if (rule.action === "REQUEST_REVIEW") where.push({ job: { hiringManager: { isActive: true } }, managerReviews: { none: unhandledReview } });
  if (rule.action === "MOVE_NEXT") {
    where.push({
      offer: null,
      // الدعوة التي جهزتها القاعدة الجاهزة أولى، فالنقل يلغيها
      automations: { none: { ruleKey: "invite_accepted", status: { in: [...PENDING] } } },
      invites: { none: { status: "OPEN" } },
      managerReviews: rule.event === "REVIEW_ACCEPTED" ? { some: { ...unhandledReview, status: "ACCEPTED" } } : { none: unhandledReview },
    });
  }
  if (rule.action === "ADD_TAG") where.push({ tags: { none: { tag: { name: rule.tag ?? "" } } } });

  const apps = await client.application.findMany({ where: { AND: where }, orderBy: { submittedAt: "asc" }, select: applicationSelect });
  return apps.flatMap((a): CustomMatch[] => {
    if (!a.stage || (a.job.openings !== null && a.job._count.applications >= a.job.openings)) return [];
    // أبدى المدير رأيه وهو في هذه المرحلة، فلا يُسأل ثانية
    const decidedAt = a.managerReviews[0]?.decidedAt;
    if (rule.action === "REQUEST_REVIEW" && decidedAt && decidedAt >= a.stageEnteredAt) return [];
    let cause = "received";
    if (rule.event === "STAGE_ENTERED" || rule.event === "STAGE_WAITING") cause = a.stageEnteredAt.toISOString();
    if (rule.event === "REVIEW_ACCEPTED") cause = a.managerReviews[0].id;
    if (rule.event === "FEEDBACK_COMPLETE") {
      // مقابلات المرحلة الحالية فقط، فمن نُقل بعد التقييم لا يُنقل ثانية
      const interviews = a.interviews.filter((i) => i.scheduledAt >= a.stageEnteredAt);
      const feedbacks = interviews.flatMap((i) => i.feedbacks);
      if (!interviews.length || interviews.some((i) => i.interviewers.some((x) => !i.feedbacks.some((f) => f.interviewerId === x.userId)))) return [];
      // التقييم قد يسبق الموعد المسجل، فوقته هو ما يثبت أنه لم يُتخذ بعده إجراء
      if (!feedbacks.some((f) => f.createdAt >= a.stageEnteredAt)) return [];
      if (since && !feedbacks.some((f) => f.createdAt >= since)) return [];
      // توصية بعدم المتابعة تحتاج قرار إنسان
      if (rule.action === "MOVE_NEXT" && feedbacks.some((f) => f.recommendation === "NO" || f.recommendation === "STRONG_NO")) return [];
      const average = overallScore(feedbacks) ?? feedbacks.reduce((sum, f) => sum + f.rating, 0) / feedbacks.length;
      if (c.minInterview && average < c.minInterview) return [];
      cause = interviews.at(-1)!.id;
    }
    const next = nextOpenStage(a.job.stages, a.stage.order);
    if (rule.action === "MOVE_NEXT") {
      if (!next) return [];
      // من ينقصه بند إلزامي يُنقل بعد اكتماله
      const before = a.job.stages.filter((s) => s.order < next.order).flatMap((s) => s.requirements);
      if (missingMandatory(before, a.requirements).length) return [];
    }
    return [{ applicationId: a.id, jobId: a.jobId, stageId: a.stage.id, dedupeKey: `${CUSTOM_RULE_KEY}:${rule.id}:${a.id}:${cause}`, next }];
  });
}

/** تسجيل ما ينطبق على قواعد الشركة الآن، ثم تنفيذ التلقائي منه. يعيد عدد ما نُفذ */
export async function runCustomRules(now: Date): Promise<number> {
  let done = 0;
  const rules = await db.customRule.findMany({ where: { active: true, archivedAt: null }, orderBy: { createdAt: "asc" } });
  // النقل آخرًا، فلا يحجب الحدث نفسه عن بقية القواعد
  rules.sort((a, b) => Number(a.action === "MOVE_NEXT") - Number(b.action === "MOVE_NEXT"));
  for (const rule of rules) {
    // خطأ في قاعدة لا يوقف غيرها
    try {
      const matches = await findCustomMatches(rule, now);
      const status = rule.mode === "AUTO" ? ("SCHEDULED" as const) : ("SUGGESTED" as const);
      const current = new Set(matches.map((m) => m.dedupeKey));
      const pending = await db.automationRun.findMany({ where: { customRuleId: rule.id, status: { in: [...PENDING] } }, select: { id: true, dedupeKey: true } });
      const stale = pending.filter((p) => !current.has(p.dedupeKey)).map((p) => p.id);
      if (stale.length) await db.automationRun.deleteMany({ where: { id: { in: stale }, status: { in: [...PENDING] } } });
      if (matches.length) {
        await inTransaction(async (tx) => {
          // القفل نفسه في الإيقاف والتعديل، فلا يُسجَّل شيء لقاعدة أوقفت الآن
          const [live] = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "CustomRule" WHERE "id" = ${rule.id} AND "active" AND "revision" = ${rule.revision} FOR SHARE`;
          if (!live) return false;
          await tx.automationRun.createMany({
            data: matches.map((m) => ({ ruleKey: CUSTOM_RULE_KEY, customRuleId: rule.id, jobId: m.jobId, applicationId: m.applicationId, dedupeKey: m.dedupeKey, status, runAt: now })),
            skipDuplicates: true,
          });
          return true;
        });
      }
      if (rule.mode === "AUTO") {
        const due = await db.automationRun.findMany({ where: { customRuleId: rule.id, status: "SCHEDULED" }, orderBy: { runAt: "asc" }, ...(rule.action === "MOVE_NEXT" ? { take: MAX_MOVES_PER_CYCLE } : {}), select: { id: true } });
        done += await executeCustomRuns(due.map((r) => r.id), null, now);
      }
    } catch (error) {
      console.error("[automation] custom rule failed", rule.id, error);
    }
  }
  return done;
}

/**
 * تنفيذ إجراءات مسجلة لقواعد الشركة: تلقائيًا (actorId فارغ) أو بقرار موظف.
 * يُعاد فحص القاعدة والشرط بعد قفل الطلب، فلا يُنفذ اقتراح قديم. يعيد عدد ما نُفذ.
 */
export async function executeCustomRuns(ids: string[], actorId: string | null, now = new Date()): Promise<number> {
  const reviews = new Map<string, number>();
  const alerts = new Map<string, { rule: CustomRule; jobId: string; applicationIds: string[] }>();
  let done = 0;
  for (const id of ids) {
    try {
      const run = await db.automationRun.findUnique({ where: { id }, include: { customRule: true } });
      if (!run?.customRule || !run.applicationId) continue;
      const { applicationId, jobId } = run;
      let rule = run.customRule;
      let match: CustomMatch | undefined;
      const ok = await inTransaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
        // قفل مشترك: لا تتغير القاعدة أثناء تنفيذها
        await tx.$queryRaw`SELECT "id" FROM "CustomRule" WHERE "id" = ${rule.id} FOR SHARE`;
        rule = await tx.customRule.findUniqueOrThrow({ where: { id: rule.id } });
        if (!isCustomRuleLive(rule) || (!actorId && rule.mode !== "AUTO")) return false;
        match = (await findCustomMatches(rule, now, applicationId, tx)).find((m) => m.dedupeKey === run.dedupeKey);
        if (!match) return false;
        const claimed = await tx.automationRun.updateMany({ where: { id, status: { in: [...PENDING] } }, data: { status: "DONE", finishedAt: now, decidedById: actorId } });
        if (claimed.count !== 1) return false;
        if (rule.action === "MOVE_NEXT") return !!(await moveIn(tx, applicationId, { ...match.next!, jobId }, match.stageId));
        if (rule.action === "REQUEST_REVIEW") return !!(await requestReviewIn(tx, applicationId, actorId));
        if (rule.action === "ADD_TAG") {
          const tag = await tx.tag.upsert({ where: { name: rule.tag! }, update: {}, create: { name: rule.tag! } });
          await tx.tagOnApplication.createMany({ data: { applicationId, tagId: tag.id }, skipDuplicates: true });
        }
        return true;
      });
      if (!ok || !match) continue;
      done += 1;
      const [action, detail] = {
        MOVE_NEXT: ["application.stage_changed", { from: match.stageId, to: match.next?.id ?? null }],
        REQUEST_REVIEW: ["review.requested", {}],
        ADD_TAG: ["application.tagged", { tag: rule.tag }],
        NOTIFY_TEAM: ["automation.team_notified", {}],
      }[rule.action] as [string, Prisma.InputJsonObject];
      if (rule.action === "REQUEST_REVIEW") reviews.set(jobId, (reviews.get(jobId) ?? 0) + 1);
      if (rule.action === "NOTIFY_TEAM") {
        const key = `${rule.id}:${jobId}`;
        alerts.set(key, { rule, jobId, applicationIds: [...(alerts.get(key)?.applicationIds ?? []), applicationId] });
      }
      await logActivity({ actorId, action, entityType: "Application", entityId: applicationId, metadata: { ...detail, rule: rule.id, revision: rule.revision, runId: id } });
    } catch (error) {
      console.error("[automation] custom run failed", id, error);
    }
  }
  // رسالة واحدة لكل وظيفة، لا رسالة لكل مرشح
  for (const [jobId, count] of reviews) await notifyReviewsRequested(jobId, count, actorId);
  for (const a of alerts.values()) await notifyRuleMatched(a.rule, a.jobId, a.applicationIds);
  return done;
}

/** إيقاف اقتراحات، فلا تُقترح ثانية للسبب نفسه */
export async function dismissCustomRuns(ids: string[], actorId: string): Promise<number> {
  const rows = await db.automationRun.updateManyAndReturn({
    where: { id: { in: ids }, customRuleId: { not: null }, status: { in: [...PENDING] } },
    data: { status: "DISMISSED", finishedAt: new Date(), decidedById: actorId },
    select: { id: true, applicationId: true, customRuleId: true },
  });
  for (const r of rows) await logActivity({ actorId, action: "automation.dismissed", entityType: "Application", entityId: r.applicationId!, metadata: { rule: r.customRuleId, runId: r.id } });
  return rows.length;
}
