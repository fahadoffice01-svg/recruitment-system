import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { AUTOMATION_RULES, RULE_KEYS, isRuleKey, type RuleConfig, type RuleKey } from "@/lib/automation-rules";
import { jobsUnder, loadRules, ruleFor } from "@/lib/company-settings";
import { runCustomRules } from "@/lib/custom-automation";
import { createInviteIn, inviteWindow } from "@/lib/interviews";
import { recordClosing, sendJobReports } from "@/lib/job-report";
import { jobAlive } from "@/lib/jobs";
import { notifyApprovalStep, notifyDocuments, notifyFeedbackLate, notifyInvite, notifyJobClosed, notifyLowApplications, notifyOffer, notifyReviewsOverdue, notifyTalentMatch } from "@/lib/notify";
import { awaitingCandidate } from "@/lib/requirement-rules";
import { covers } from "@/lib/scope";
import { jobsWithFit } from "@/lib/talent-match";
import { inTransaction } from "@/lib/transaction";
import type { Prisma } from "@/generated/prisma/client";

/** وظيفة ينطبق عليها شرط القاعدة الآن. version يكشف أي تعديل على الوظيفة بين الفحص والتنفيذ */
type Match = {
  jobId: string;
  dedupeKey: string;
  version?: Date;
  applicationId?: string;
  people?: number;
  interview?: { id: string; alert: boolean };
  offer?: { id: string; expiresAt: Date; expired: boolean };
  documents?: { reminder: boolean };
  step?: { id: string; requestId: string; escalate: boolean; escalateTo: string | null };
};

/** إيقاف مهلة العروض يخص العروض الجديدة. ما أُرسل بمهلة يبقى تذكيره وتنبيهه */
const RUNS_WHEN_OFF = new Set<RuleKey>(["offer_expiry"]);

const FEEDBACK_LOOKBACK_MS = 30 * 86_400_000;

/** مرشح قبله المدير المباشر ولم يُتخذ بعده إجراء، ووظيفته حُدد لها مكان المقابلة */
const inviteReadyWhere = {
  status: "ACTIVE",
  offer: null,
  managerReviews: { some: { status: "ACCEPTED", isLatest: true, handledAt: null } },
  invites: { none: { status: "OPEN" } },
  interviews: { none: { status: { in: ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] } } },
  job: { ...jobAlive, hiringManager: { isActive: true }, OR: [{ interviewLocation: { not: null } }, { interviewUrl: { not: null } }] },
} satisfies Prisma.ApplicationWhereInput;

const openingsSelect = { openings: true, _count: { select: { applications: { where: { status: "HIRED" } } } } } satisfies Prisma.JobSelect;
const isFilled = (job: { openings: number | null; _count: { applications: number } }) => job.openings !== null && job._count.applications >= job.openings;

/** ما ينطبق عليه شرط القاعدة في وظائف scope، أو كل الوظائف إن كان فارغًا */
export async function findMatches(key: RuleKey, params: RuleConfig["params"], now = new Date(), scope: Prisma.JobWhereInput = {}): Promise<Match[]> {
  const match = (id: string, version: Date, cause: string): Match => ({ jobId: id, version, dedupeKey: `${key}:${id}:${cause}` });
  const base = { ...scope, status: "PUBLISHED" } satisfies Prisma.JobWhereInput;

  if (key === "job_expired") {
    const jobs = await db.job.findMany({ where: { ...base, closesAt: { lt: now } }, select: { id: true, updatedAt: true, closesAt: true } });
    return jobs.map((j) => match(j.id, j.updatedAt, j.closesAt!.toISOString()));
  }
  if (key === "job_filled") {
    const jobs = await db.job.findMany({
      where: { ...base, openings: { not: null } },
      select: { id: true, updatedAt: true, ...openingsSelect },
    });
    // إعادة نشر وظيفة مكتملة لا تُغلقها من جديد إلا بعد تعيين آخر
    return jobs.filter(isFilled).map((j) => match(j.id, j.updatedAt, `${j.openings}/${j._count.applications}`));
  }
  if (key === "talent_match") {
    return (await jobsWithFit(scope, params.minPeople, now)).map((j) => ({ jobId: j.id, dedupeKey: `${key}:${j.id}`, people: j.count }));
  }
  if (key === "review_overdue") {
    const jobs = await db.job.findMany({
      where: {
        AND: [scope, jobAlive],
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
  if (key === "invite_accepted") {
    const apps = await db.application.findMany({ where: { AND: [inviteReadyWhere, { job: scope }] }, select: { id: true, jobId: true, job: { select: openingsSelect }, managerReviews: { where: { isLatest: true }, select: { id: true } } } });
    return apps.filter((a) => !isFilled(a.job)).map((a) => ({ jobId: a.jobId, applicationId: a.id, dedupeKey: `${key}:${a.id}:${a.managerReviews[0].id}` }));
  }
  if (key === "feedback_overdue") {
    const interviews = await db.interview.findMany({
      where: {
        // طلب تغيير الموعد المعلّق يعني أن المقابلة لم تتم غالبًا
        status: { in: ["SCHEDULED", "CONFIRMED", "COMPLETED"] },
        application: { status: "ACTIVE", job: { AND: [scope, jobAlive] } },
        // الأقدم من ذلك لا يُلاحق، فتفعيل القاعدة لا يرسل بريدًا عن مقابلات قديمة
        scheduledAt: { lt: now, gte: new Date(now.getTime() - FEEDBACK_LOOKBACK_MS) },
      },
      select: { id: true, scheduledAt: true, durationMinutes: true, applicationId: true, application: { select: { jobId: true } }, interviewers: { select: { userId: true } }, feedbacks: { select: { interviewerId: true } } },
    });
    const runKey = (i: { id: string; scheduledAt: Date }, step: string) => `${key}:${i.id}:${i.scheduledAt.toISOString()}:${step}`;
    const reminded = new Map(
      (await db.automationRun.findMany({ where: { ruleKey: key, status: "DONE", dedupeKey: { in: interviews.map((i) => runKey(i, "remind")) } }, select: { dedupeKey: true, finishedAt: true } })).map((r) => [r.dedupeKey, r.finishedAt!]),
    );
    // المقيّم يأخذ فرصته بعد التذكير، ولو كان التأخر سابقًا لتفعيل القاعدة
    const graceMs = Math.max(params.alertHours - params.remindHours, 1) * 3_600_000;
    return interviews.flatMap((i) => {
      if (i.interviewers.every((x) => i.feedbacks.some((f) => f.interviewerId === x.userId))) return [];
      const late = now.getTime() - i.scheduledAt.getTime() - i.durationMinutes * 60_000;
      const remindedAt = reminded.get(runKey(i, "remind"));
      if (!remindedAt && late < params.remindHours * 3_600_000) return [];
      const alert = !!remindedAt;
      if (alert && (late < params.alertHours * 3_600_000 || now.getTime() - remindedAt.getTime() < graceMs)) return [];
      return { jobId: i.application.jobId, applicationId: i.applicationId, dedupeKey: runKey(i, alert ? "alert" : "remind"), interview: { id: i.id, alert } };
    });
  }
  if (key === "offer_expiry") {
    const day = 86_400_000;
    const offers = await db.offer.findMany({
      where: { status: "SENT", expiresAt: { lte: new Date(now.getTime() + day) }, application: { status: "ACTIVE", job: scope } },
      select: { id: true, expiresAt: true, sentAt: true, applicationId: true, application: { select: { jobId: true } } },
    });
    return offers.flatMap((o) => {
      const expired = o.expiresAt! <= now;
      // عرض أُرسل اليوم لا يحتاج تذكيرًا اليوم
      if (!expired && o.sentAt && now.getTime() - o.sentAt.getTime() < day) return [];
      return { jobId: o.application.jobId, applicationId: o.applicationId, dedupeKey: `${key}:${o.id}:${o.expiresAt!.toISOString()}:${expired ? "expired" : "remind"}`, offer: { id: o.id, expiresAt: o.expiresAt!, expired } };
    });
  }
  if (key === "documents_missing") {
    const apps = await db.application.findMany({
      where: { status: "ACTIVE", job: { AND: [scope, jobAlive], stages: { some: { requirements: { some: { type: "DOCUMENT" } } } } } },
      select: {
        id: true,
        jobId: true,
        stage: { select: { order: true } },
        job: { select: { ...openingsSelect, stages: { orderBy: { order: "asc" }, select: { id: true, order: true, requirements: { where: { type: "DOCUMENT" }, select: { id: true, type: true, mandatory: true } } } } } },
        requirements: { select: { requirementId: true, status: true, decidedAt: true } },
        automations: { where: { ruleKey: key, status: "DONE" }, select: { dedupeKey: true, finishedAt: true } },
      },
    });
    return apps.flatMap((a) => {
      // آخر مرحلة بلغها وفيها مستندات. الانتقال إلى مرحلة بلا مستندات لا يعيد الطلب
      const reached = a.job.stages.filter((s) => s.order <= (a.stage?.order ?? 0) && s.requirements.length);
      const current = reached.at(-1);
      // وظيفة اكتملت شواغرها لا تجمع مستندات جديدة
      if (!current || isFilled(a.job)) return [];
      const prefix = `${key}:${a.id}:${current.id}:`;
      const runs = a.automations.filter((r) => r.dedupeKey.startsWith(prefix));
      const match = (reminder: boolean): Match => ({ jobId: a.jobId, applicationId: a.id, dedupeKey: `${prefix}${runs.length}`, documents: { reminder } });
      if (!runs.length && current.requirements.some((r) => !a.requirements.some((i) => i.requirementId === r.id))) return match(false);
      const waiting = awaitingCandidate(reached.flatMap((s) => s.requirements), a.requirements).filter((r) => r.mandatory);
      if (!waiting.length) return [];
      // طلب بديل لمستند يبدأ عدّ التذكيرات من جديد
      const rejectedAt = Math.max(0, ...a.requirements.filter((i) => i.status === "REJECTED" && waiting.some((r) => r.id === i.requirementId)).map((i) => i.decidedAt?.getTime() ?? 0));
      const times = runs.map((r) => r.finishedAt!.getTime()).sort((x, y) => x - y);
      const sent = rejectedAt ? times.filter((x) => x > rejectedAt).length : times.length - 1;
      const last = Math.max(rejectedAt, times.at(-1) ?? 0);
      return sent < params.maxReminders && now.getTime() - last >= params.remindDays * 86_400_000 ? match(true) : [];
    });
  }
  if (key === "approval_overdue") {
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
    const jobOf = { select: { id: true, companyId: true } } as const;
    const steps = await db.approvalStep.findMany({
      where: {
        status: "PENDING",
        activatedAt: { lte: hoursAgo(Math.min(params.remindHours, params.escalateHours)) },
        request: {
          status: "PENDING",
          OR: [
            { kind: "JOB", job: scope },
            { kind: "OFFER", application: { status: "ACTIVE", job: scope } },
          ],
        },
      },
      select: {
        id: true,
        activatedAt: true,
        escalatedAt: true,
        approver: { select: { manager: { select: { id: true, isActive: true, companyId: true } } } },
        request: { select: { id: true, submitterIds: true, job: jobOf, application: { select: { job: jobOf } } } },
      },
    });
    return steps.flatMap((s) => {
      const escalate = s.activatedAt! <= hoursAgo(params.escalateHours);
      if (escalate && s.escalatedAt) return [];
      const manager = s.approver?.manager;
      const job = (s.request.job ?? s.request.application?.job)!;
      // بلا مدير صالح في شركة الوظيفة أو المجموعة يصل التصعيد إلى مدراء النظام
      const escalateTo = manager?.isActive && covers(manager, job.companyId) && !s.request.submitterIds.includes(manager.id) ? manager.id : null;
      return {
        jobId: job.id,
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
    // خلل في قاعدة لا يوقف غيرها
    try {
      const wanted: Prisma.AutomationRunCreateManyInput[] = [];
      // كل شركة بإعدادها، وما بقي من الشركات بإعداد المجموعة
      for (const rule of rules[key]) {
        const { mode, params } = rule.config;
        if (mode === "OFF" && !RUNS_WHEN_OFF.has(key)) continue;
        const status = mode === "SUGGEST" ? ("SUGGESTED" as const) : ("SCHEDULED" as const);
        const runAt = mode === "DELAYED" ? new Date(now.getTime() + params.delayHours * 3_600_000) : now;
        const matches = await findMatches(key, params, now, jobsUnder(rule, rules[key]));
        wanted.push(...matches.map((m) => ({ ruleKey: key, jobId: m.jobId, applicationId: m.applicationId, dedupeKey: m.dedupeKey, status, runAt })));
      }
      const pending = await db.automationRun.findMany({ where: { ruleKey: key, status: { in: ["SUGGESTED", "SCHEDULED"] } }, select: { id: true, dedupeKey: true, status: true } });
      // ما لم يعد شرطه قائمًا (مُدّد الموعد) أو سُجل بوضع سابق يُحذف، فيُسجل من جديد إن كان قائمًا
      const current = new Map(wanted.map((w) => [w.dedupeKey, w.status]));
      const stale = pending.filter((p) => current.get(p.dedupeKey) !== p.status).map((p) => p.id);
      if (stale.length) await db.automationRun.deleteMany({ where: { id: { in: stale }, status: { in: ["SUGGESTED", "SCHEDULED"] } } });
      if (wanted.length) await db.automationRun.createMany({ data: wanted, skipDuplicates: true });
    } catch (error) {
      console.error("[automation] rule failed", key, error);
    }
  }

  const due = await db.automationRun.findMany({ where: { status: "SCHEDULED", runAt: { lte: now }, customRuleId: null }, select: { id: true }, orderBy: { runAt: "asc" } });
  for (const { id } of due) {
    // خطأ في إجراء لا يوقف بقية الدورة، ويُعاد في الدورة التالية
    try {
      if (await executeRun(id, null, now)) done += 1;
    } catch (error) {
      console.error("[automation] run failed", id, error);
    }
  }
  // بعد القواعد الجاهزة، فالدعوة التي تجهزها تسبق نقل المرشح
  done += await runCustomRules(now);
  await sendJobReports(now);
  return { paused: false, done };
}

/** تنفيذ إجراء مسجل: تلقائيًا (actorId فارغ) أو بضغطة موظف. يعيد false إن لم يعد الإجراء صالحًا */
export async function executeRun(id: string, actorId: string | null, now = new Date()): Promise<boolean> {
  const run = await db.automationRun.findUnique({ where: { id }, include: { job: { select: { companyId: true } } } });
  if (!run || !isRuleKey(run.ruleKey)) return false;
  const key = run.ruleKey;
  const config = await ruleFor(key, run.job.companyId);
  // قد يكون الوضع تغيّر بعد بدء الدورة
  if (!actorId && ((config.mode === "OFF" && !RUNS_WHEN_OFF.has(key)) || config.mode === "SUGGEST")) return false;
  const match = (await findMatches(key, config.params, now, { id: run.jobId })).find((m) => m.dedupeKey === run.dedupeKey);
  if (!match) return false;

  const { action } = AUTOMATION_RULES[key];
  const { step, applicationId, interview, offer, documents } = match;
  let inviteId = "";
  const ok = await inTransaction(async (tx) => {
    // الطلب قبل الإجراء، كترتيب حذف المتقدم وإجراءات الفريق
    if (applicationId) await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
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
    // رد المتقدم أو مُددت المهلة بين الفحص والتنفيذ
    if (offer) return (await tx.offer.count({ where: { id: offer.id, status: "SENT", expiresAt: offer.expiresAt } })) === 1;
    if (documents) return (await tx.application.count({ where: { id: applicationId, status: "ACTIVE" } })) === 1;
    if (action === "send_invite") {
      const created = await sendInvite(tx, applicationId!, actorId, config.params, now);
      inviteId = created ?? "";
      return !!created;
    }
    if (action !== "close_job") return true;
    // شرط النسخة يحمي تعديلًا وصل بعد الفحص، مثل تمديد موعد الإغلاق
    const closed = await tx.job.updateMany({ where: { id: run.jobId, status: "PUBLISHED", updatedAt: match.version }, data: { status: "CLOSED" } });
    if (closed.count !== 1) return false;
    await recordClosing(tx, run.jobId, { reason: key === "job_filled" ? "FILLED" : "EXPIRED", closedById: actorId });
    return true;
  });
  if (!ok) return false;

  if (action === "send_invite") {
    await logActivity({ actorId, action: "interview.invited", entityType: "Application", entityId: applicationId!, metadata: { rule: key, runId: id } });
    await notifyInvite(inviteId, "interview.invite");
    return true;
  }
  if (offer) {
    await logActivity({ actorId, action: offer.expired ? "offer.expired" : "offer.reminded", entityType: "Application", entityId: applicationId!, metadata: { rule: key, runId: id } });
    await notifyOffer(applicationId!, offer.expired ? "offer.expired" : "offer.reminder");
    return true;
  }
  if (documents) {
    await logActivity({ actorId, action: documents.reminder ? "document.reminded" : "document.requested", entityType: "Application", entityId: applicationId!, metadata: { rule: key, runId: id } });
    await notifyDocuments(applicationId!, documents.reminder);
    return true;
  }
  if (interview) {
    await logActivity({ actorId, action: interview.alert ? "interview.feedback_alerted" : "interview.feedback_reminded", entityType: "Interview", entityId: interview.id, metadata: { rule: key, runId: id } });
    await notifyFeedbackLate(interview.id, interview.alert);
    return true;
  }

  if (action === "suggest_talent" && !(await notifyTalentMatch(run.jobId, match.people!))) {
    // رسالة واحدة لكل وظيفة، فلا تضيع بخلل عابر. تُعاد في الدورة التالية
    await db.automationRun.updateMany({ where: { id, status: "DONE" }, data: { status: "SCHEDULED", finishedAt: null, decidedById: null } });
    return false;
  }
  const logged = { close_job: "job.auto_closed", alert_low_applications: "job.low_applications", suggest_talent: "talent_pool.suggested", chase_reviews: "review.reminded", chase_approval: step?.escalate ? "approval.escalated" : "approval.reminded" }[action as Exclude<typeof action, "send_invite" | "chase_feedback" | "chase_offer" | "chase_documents">];
  await logActivity({ actorId, action: logged, entityType: "Job", entityId: run.jobId, metadata: { rule: key, runId: id, ...(match.people ? { people: match.people } : {}) } });
  if (action === "close_job") await notifyJobClosed(run.jobId, key === "job_filled" ? "filled" : "expired", actorId);
  else if (action === "alert_low_applications") await notifyLowApplications(run.jobId);
  else if (action === "chase_reviews") await notifyReviewsOverdue(run.jobId);
  else if (step) await notifyApprovalStep(step.requestId, step.escalate ? "escalated" : "reminder");
  return true;
}

/** دعوة بتفاصيل المقابلة المحفوظة في الوظيفة، والمقيّم هو المدير المباشر. فارغ إن تغيّر حال المرشح أو لم يوجد موعد متاح */
async function sendInvite(tx: Prisma.TransactionClient, applicationId: string, actorId: string | null, params: RuleConfig["params"], now: Date): Promise<string | null> {
  const app = await tx.application.findFirst({ where: { AND: [{ id: applicationId }, inviteReadyWhere] }, select: { job: { include: { _count: openingsSelect._count } } } });
  if (!app || isFilled(app.job)) return null;
  const { job } = app;
  const result = await createInviteIn(tx, actorId, applicationId, {
    type: job.interviewType,
    durationMinutes: job.interviewMinutes,
    location: job.interviewLocation ?? undefined,
    meetingUrl: job.interviewUrl ?? undefined,
    interviewerIds: [job.hiringManagerId!],
    ...(await inviteWindow(job.companyId, params.rangeDays, params.deadlineDays, now, tx)),
  });
  return "inviteId" in result ? result.inviteId : null;
}
