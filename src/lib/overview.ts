import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import { OFFER_VIEWERS, allows, can } from "@/lib/roles";
import { applicationScope, companyJobs, jobScope } from "@/lib/scope";
import { isHiringDone, remainingWhere } from "@/lib/jobs";
import { decidableSteps } from "@/lib/approvals";
import { pendingReviewsWhere } from "@/lib/manager-review";
import { loadSla, type Sla } from "@/lib/company-settings";
import { MESSAGE_STATUSES } from "@/lib/message-rules";
import type { Prisma } from "@/generated/prisma/client";

const TOP = 5;

export type QueueKey = "feedbackDue" | "approvals" | "reviews" | "invitesReady" | "managerAccepted" | "managerDeclined" | "jobsToApprove" | "jobsToPrepare" | "offersToSend" | "offersExpired" | "documents" | "messages" | "suggestions" | "automation" | "wrapUp" | "reschedules" | "inviteExpired" | "stuck" | "newApplications" | "upcoming";
export type QueueItem = { id: string; href: string; title: string; jobAr: string; jobEn: string; date: Date };
export type Queue = { key: QueueKey; count: number; items: QueueItem[]; allHref?: string };

const PENDING_RUN = ["SUGGESTED", "SCHEDULED"] as const;

/** قوائم المرشحين نفسها في لوحة المهام وفي فلتر صفحة المرشحين */
export const CANDIDATE_QUEUES = ["stuck", "new", "ready", "accepted", "declined", "noslot", "documents", "messages", "offers", "expired"] as const;
export type CandidateQueue = (typeof CANDIDATE_QUEUES)[number];

export function candidateQueueWhere(queue: CandidateQueue, now: Date, sla: Sla): Prisma.ApplicationWhereInput {
  switch (queue) {
    case "stuck":
      return { status: "ACTIVE", AND: [sla.stuck] };
    case "new":
      // لم يبدأ أحد بمراجعتها: في المرحلة الأولى وبلا تقييم، ولم تصبح متأخرة بعد
      return { status: "ACTIVE", rating: null, stage: { order: 0 }, AND: [sla.onTime] };
    case "accepted":
      // قبلهم المدير المباشر ولم يتخذ فريق التوظيف الخطوة التالية بعد
      // ومن جُهزت دعوته يظهر في قائمة الدعوات وحدها
      return { status: "ACTIVE", offer: null, managerReviews: { some: { status: "ACCEPTED", isLatest: true, handledAt: null } }, automations: { none: { ruleKey: "invite_accepted", status: { in: [...PENDING_RUN] } } } };
    case "ready":
      // جهّزت الأتمتة دعوتهم لاختيار موعد المقابلة
      return { status: "ACTIVE", automations: { some: { ruleKey: "invite_accepted", status: { in: [...PENDING_RUN] } } } };
    case "declined":
      return { status: "ACTIVE", offer: null, managerReviews: { some: { status: "DECLINED", isLatest: true, handledAt: null } } };
    case "noslot":
      // انتهت مهلة اختيار الموعد دون حجز، وينتظر دعوة جديدة أو جدولة يدوية
      return { status: "ACTIVE", offer: null, invites: { some: { status: "EXPIRED" } } };
    case "documents":
      // رفع المرشح مستندًا وينتظر قبوله أو طلب بديل
      return { status: "ACTIVE", requirements: { some: { status: "SUBMITTED" } } };
    case "messages":
      // رد المرشح على رسالة ولم يُجب بعد
      return { status: { in: [...MESSAGE_STATUSES] }, messages: { some: { fromCandidate: true, handledAt: null } } };
    case "expired":
      return { status: "ACTIVE", offer: { status: "SENT", expiresAt: { lte: now } } };
    case "offers":
      return { status: "ACTIVE", offer: { status: "DRAFT" }, approvals: { none: { status: "PENDING" } } };
  }
}

/** المقابلات التي يراها الموظف: مقابلات وظائف نطاقه لمن يطّلع على المرشحين، وما أُسند إليه للجميع */
export function interviewScope(user: CurrentUser): Prisma.InterviewWhereInput {
  const mine = { interviewers: { some: { userId: user.id } } };
  if (!can(user, "candidates.view")) return mine;
  return user.companyId ? { AND: [{ OR: [{ application: applicationScope(user) }, mine] }] } : {};
}

/** مقابلات مضى موعدها وتنتظر تقييم هذا المقيّم */
export function feedbackDueWhere(userId: string, now: Date): Prisma.InterviewWhereInput {
  return {
    interviewers: { some: { userId } },
    scheduledAt: { lt: now },
    // طلب تغيير الموعد المعلّق يعني أن المقابلة لم تتم غالبًا
    status: { in: ["SCHEDULED", "CONFIRMED", "COMPLETED"] },
    feedbacks: { none: { interviewerId: userId } },
    application: { status: "ACTIVE" },
  };
}

const person = { select: { user: { select: { name: true, email: true } } } } as const;
const jobTitle = { select: { titleAr: true, titleEn: true } } as const;

async function applicationQueue(
  key: QueueKey,
  where: Prisma.ApplicationWhereInput,
  sort: "stageEnteredAt" | "submittedAt",
  allHref?: string,
): Promise<Queue> {
  const [count, rows] = await Promise.all([
    db.application.count({ where }),
    db.application.findMany({ where, orderBy: { [sort]: "asc" }, take: TOP, select: { id: true, stageEnteredAt: true, submittedAt: true, job: jobTitle, profile: person } }),
  ]);
  return {
    key,
    count,
    allHref,
    items: rows.map((a) => ({
      id: a.id,
      href: `/dashboard/applications/${a.id}`,
      title: a.profile.user.name ?? a.profile.user.email,
      jobAr: a.job.titleAr,
      jobEn: a.job.titleEn,
      date: a[sort],
    })),
  };
}

async function interviewQueue(key: QueueKey, where: Prisma.InterviewWhereInput, showEmail: boolean, allHref: string): Promise<Queue> {
  const [count, rows] = await Promise.all([
    db.interview.count({ where }),
    db.interview.findMany({ where, orderBy: { scheduledAt: "asc" }, take: TOP, select: { id: true, scheduledAt: true, application: { select: { id: true, job: jobTitle, profile: person } } } }),
  ]);
  return {
    key,
    count,
    allHref,
    items: rows.map((i) => ({
      id: i.id,
      href: `/dashboard/applications/${i.application.id}`,
      // المقيّم لا يرى بريد المتقدم
      title: i.application.profile.user.name ?? (showEmail ? i.application.profile.user.email : "—"),
      jobAr: i.application.job.titleAr,
      jobEn: i.application.job.titleEn,
      date: i.scheduledAt,
    })),
  };
}

/** قائمة المهام التي تنتظر المستخدم الحالي، حسب صلاحياته. القوائم الفارغة لا تُعاد */
export async function getWorkQueues(user: CurrentUser, now = new Date()): Promise<Queue[]> {
  const recruits = can(user, "candidates.manage");
  const sla = await loadSla(now);
  const inScope = (where: Prisma.ApplicationWhereInput) => ({ AND: [applicationScope(user), where] });

  const tasks: Promise<Queue>[] = [
    interviewQueue(
      "feedbackDue",
      feedbackDueWhere(user.id, now),
      can(user, "candidates.view"),
      "/dashboard/interviews?view=feedback",
    ),
    (async (): Promise<Queue> => {
      const where = pendingReviewsWhere(user.id);
      const [count, rows] = await Promise.all([
        db.managerReview.count({ where }),
        db.managerReview.findMany({
          where,
          orderBy: { createdAt: "asc" },
          take: TOP,
          select: { id: true, createdAt: true, application: { select: { job: jobTitle, profile: { select: { user: { select: { name: true } } } } } } },
        }),
      ]);
      return {
        key: "reviews",
        count,
        allHref: "/dashboard/reviews",
        items: rows.map(({ id, createdAt, application: a }) => ({ id, href: "/dashboard/reviews", title: a.profile.user.name ?? "—", jobAr: a.job.titleAr, jobEn: a.job.titleEn, date: createdAt })),
      };
    })(),
    (async (): Promise<Queue> => {
      const where = await decidableSteps(user, "mine");
      const [count, rows] = await Promise.all([
        db.approvalStep.count({ where }),
        db.approvalStep.findMany({
          where,
          orderBy: { activatedAt: "asc" },
          take: TOP,
          select: { id: true, activatedAt: true, request: { select: { job: jobTitle, application: { select: { job: jobTitle, profile: person } } } } },
        }),
      ]);
      return {
        key: "approvals",
        count,
        allHref: "/dashboard/approvals",
        items: rows.map(({ id, activatedAt, request }) => {
          const job = (request.job ?? request.application?.job)!;
          const candidate = request.application?.profile.user;
          return { id, href: "/dashboard/approvals", title: candidate ? (candidate.name ?? candidate.email) : "", jobAr: job.titleAr, jobEn: job.titleEn, date: activatedAt! };
        }),
      };
    })(),
  ];
  if (can(user, "jobs.edit")) {
    tasks.push(
      (async (): Promise<Queue> => {
        // اعتُمد احتياجها وتنتظر إعلانها. وما بلا مسؤول يظهر لكل من يعدّل الوظائف
        const where = { ...jobScope(user), status: "DRAFT", requisition: { isNot: null }, OR: [{ recruiterId: user.id }, { recruiterId: null }] } satisfies Prisma.JobWhereInput;
        const [count, rows] = await Promise.all([
          db.job.count({ where }),
          db.job.findMany({ where, orderBy: { updatedAt: "asc" }, take: TOP, select: { id: true, titleAr: true, titleEn: true, updatedAt: true } }),
        ]);
        return {
          key: "jobsToPrepare",
          count,
          allHref: "/dashboard/jobs?status=DRAFT",
          items: rows.map((j) => ({ id: j.id, href: `/dashboard/jobs/${j.id}`, title: "", jobAr: j.titleAr, jobEn: j.titleEn, date: j.updatedAt })),
        };
      })(),
    );
  }
  if (can(user, "jobs.approve")) {
    tasks.push(
      (async (): Promise<Queue> => {
        // ما له سلسلة يظهر في قائمة الاعتمادات لمعتمد خطوته
        const where = { ...jobScope(user), status: "PENDING_APPROVAL", approvals: { none: { status: "PENDING" } } } satisfies Prisma.JobWhereInput;
        const [count, rows] = await Promise.all([
          db.job.count({ where }),
          db.job.findMany({ where, orderBy: { updatedAt: "asc" }, take: TOP, select: { id: true, titleAr: true, titleEn: true, updatedAt: true } }),
        ]);
        return {
          key: "jobsToApprove",
          count,
          allHref: "/dashboard/jobs",
          items: rows.map((j) => ({ id: j.id, href: `/dashboard/jobs/${j.id}`, title: "", jobAr: j.titleAr, jobEn: j.titleEn, date: j.updatedAt })),
        };
      })(),
      (async (): Promise<Queue> => {
        const where = { status: { in: [...PENDING_RUN] }, applicationId: null, job: companyJobs(user) } satisfies Prisma.AutomationRunWhereInput;
        const [count, rows] = await Promise.all([
          db.automationRun.count({ where }),
          db.automationRun.findMany({ where, orderBy: { runAt: "asc" }, take: TOP, select: { id: true, runAt: true, job: { select: { id: true, status: true, titleAr: true, titleEn: true } } } }),
        ]);
        return {
          key: "automation",
          count,
          allHref: can(user, "settings.manage") ? "/dashboard/settings/automation" : undefined,
          items: rows.map((r) => ({ id: r.id, href: `/dashboard/${r.job.status === "REQUESTED" ? "requisitions" : "jobs"}/${r.job.id}`, title: "", jobAr: r.job.titleAr, jobEn: r.job.titleEn, date: r.runAt })),
        };
      })(),
    );
  }
  if (can(user, "offers.approve")) tasks.push(applicationQueue("offersToSend", inScope(candidateQueueWhere("offers", now, sla)), "stageEnteredAt", "/dashboard/candidates?queue=offers"));
  if (allows(user, OFFER_VIEWERS)) tasks.push(applicationQueue("offersExpired", inScope(candidateQueueWhere("expired", now, sla)), "stageEnteredAt", "/dashboard/candidates?queue=expired"));
  if (recruits) {
    tasks.push(
      (async (): Promise<Queue> => {
        const where = {
          ...jobScope(user),
          status: "CLOSED",
          AND: [{ OR: [{ applications: { some: { status: "HIRED" } } }, { closing: { reason: "CANCELLED" } }] }, { applications: { some: remainingWhere } }],
        } satisfies Prisma.JobWhereInput;
        const jobs = await db.job.findMany({
          where,
          orderBy: { updatedAt: "asc" },
          select: {
            id: true, titleAr: true, titleEn: true, updatedAt: true, status: true, openings: true, closing: { select: { reason: true } },
            _count: { select: { applications: { where: { status: "HIRED" } } } },
          },
        });
        const done = jobs.filter((j) => isHiringDone(j, j._count.applications));
        const rows = done.slice(0, TOP);
        return {
          key: "wrapUp",
          count: done.length,
          allHref: "/dashboard/jobs?status=CLOSED",
          items: rows.map((j) => ({ id: j.id, href: `/dashboard/jobs/${j.id}`, title: "", jobAr: j.titleAr, jobEn: j.titleEn, date: j.updatedAt })),
        };
      })(),
      (async (): Promise<Queue> => {
        const where = { customRuleId: { not: null }, status: "SUGGESTED", job: jobScope(user) } satisfies Prisma.AutomationRunWhereInput;
        const [count, rows] = await Promise.all([
          db.automationRun.count({ where }),
          db.automationRun.findMany({ where, orderBy: { createdAt: "asc" }, take: TOP, select: { id: true, createdAt: true, applicationId: true, application: { select: { profile: person } }, job: jobTitle } }),
        ]);
        return {
          key: "suggestions",
          count,
          allHref: "/dashboard/suggestions",
          items: rows.map((r) => ({ id: r.id, href: `/dashboard/applications/${r.applicationId}`, title: r.application?.profile.user.name ?? r.application?.profile.user.email ?? "", jobAr: r.job.titleAr, jobEn: r.job.titleEn, date: r.createdAt })),
        };
      })(),
      interviewQueue("reschedules", { status: "RESCHEDULE_REQUESTED", application: inScope({ status: "ACTIVE" }) }, true, "/dashboard/interviews"),
      applicationQueue("inviteExpired", inScope(candidateQueueWhere("noslot", now, sla)), "stageEnteredAt", "/dashboard/candidates?queue=noslot"),
      applicationQueue("documents", inScope(candidateQueueWhere("documents", now, sla)), "stageEnteredAt", "/dashboard/candidates?queue=documents"),
      (async (): Promise<Queue> => {
        const application = inScope(candidateQueueWhere("messages", now, sla));
        const [count, rows] = await Promise.all([
          db.application.count({ where: application }),
          // الأقدم انتظارًا أولًا، ومرشح واحد في كل سطر
          db.message.findMany({ where: { fromCandidate: true, handledAt: null, application }, distinct: ["applicationId"], orderBy: { createdAt: "asc" }, take: TOP, select: { applicationId: true, createdAt: true, application: { select: { job: jobTitle, profile: person } } } }),
        ]);
        return {
          key: "messages",
          count,
          allHref: "/dashboard/candidates?queue=messages",
          items: rows.map((m) => ({ id: m.applicationId, href: `/dashboard/applications/${m.applicationId}`, title: m.application.profile.user.name ?? m.application.profile.user.email, jobAr: m.application.job.titleAr, jobEn: m.application.job.titleEn, date: m.createdAt })),
        };
      })(),
      applicationQueue("invitesReady", inScope(candidateQueueWhere("ready", now, sla)), "stageEnteredAt", "/dashboard/candidates?queue=ready"),
      applicationQueue("managerAccepted", inScope(candidateQueueWhere("accepted", now, sla)), "stageEnteredAt", "/dashboard/candidates?queue=accepted"),
      applicationQueue("managerDeclined", inScope(candidateQueueWhere("declined", now, sla)), "stageEnteredAt", "/dashboard/candidates?queue=declined"),
      applicationQueue("stuck", inScope(candidateQueueWhere("stuck", now, sla)), "stageEnteredAt", "/dashboard/candidates?queue=stuck"),
      applicationQueue("newApplications", inScope(candidateQueueWhere("new", now, sla)), "submittedAt", "/dashboard/candidates?queue=new"),
    );
  }
  tasks.push(
    interviewQueue(
      "upcoming",
      {
        // مهام من يطّلع فقط هي مقابلاته، لا مقابلات غيره
        ...(recruits ? interviewScope(user) : { interviewers: { some: { userId: user.id } } }),
        scheduledAt: { gte: now, lt: new Date(now.getTime() + 48 * 3600 * 1000) },
        status: { in: ["SCHEDULED", "CONFIRMED"] },
      },
      can(user, "candidates.view"),
      "/dashboard/interviews",
    ),
  );
  return (await Promise.all(tasks)).filter((q) => q.count > 0);
}
