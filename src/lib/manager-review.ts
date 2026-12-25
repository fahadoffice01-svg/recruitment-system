import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import type { CurrentUser } from "@/lib/dal";
import { notifyReviewDecided, notifyReviewsRequested } from "@/lib/notify";
import { inTransaction } from "@/lib/transaction";
import type { Prisma } from "@/generated/prisma/client";

/** ما ينتظر رأي هذا الموظف بصفته المدير المباشر للوظيفة الآن، فيتبع تغيير المدير */
export function pendingReviewsWhere(managerId: string): Prisma.ManagerReviewWhereInput {
  return { status: "PENDING", application: { status: "ACTIVE", job: { hiringManagerId: managerId } } };
}

/** طلب رأي المدير المباشر في مرشح داخل معاملة. فارغ إن لم يكن الطلب صالحًا. requestedById فارغ لقاعدة تلقائية */
export async function requestReviewIn(tx: Prisma.TransactionClient, applicationId: string, requestedById: string | null): Promise<{ jobId: string } | null> {
  // القفل يمنع طلبين معلّقين للمرشح نفسه
  await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
  const app = await tx.application.findFirst({
    where: { id: applicationId, status: "ACTIVE", job: { hiringManager: { isActive: true } }, managerReviews: { none: { status: "PENDING" } } },
    select: { jobId: true },
  });
  if (!app) return null;
  await tx.managerReview.updateMany({ where: { applicationId, isLatest: true }, data: { isLatest: false } });
  await tx.managerReview.create({ data: { applicationId, requestedById } });
  return app;
}

/**
 * إرسال مرشحين إلى المدير المباشر لوظائفهم. يعيد عدد من أُرسل فعلًا:
 * يتخطى غير النشط، ومن ينتظر رأي المدير أصلًا، ووظيفة بلا مدير مباشر نشط.
 */
export async function requestReviews(user: CurrentUser, applicationIds: string[]): Promise<number> {
  const sent = new Map<string, number>();
  for (const id of applicationIds) {
    let jobId = "";
    const created = await inTransaction(async (tx) => {
      const app = await requestReviewIn(tx, id, user.id);
      jobId = app?.jobId ?? "";
      return !!app;
    });
    if (!created) continue;
    sent.set(jobId, (sent.get(jobId) ?? 0) + 1);
    await logActivity({ actorId: user.id, action: "review.requested", entityType: "Application", entityId: id });
  }
  // رسالة واحدة لكل وظيفة، لا رسالة لكل مرشح
  for (const [jobId, count] of sent) await notifyReviewsRequested(jobId, count, user.id);
  return [...sent.values()].reduce((a, b) => a + b, 0);
}

/** فريق التوظيف اتخذ الخطوة التالية بعد رأي المدير، فلا يبقى المرشح في المهام */
export async function markReviewHandled(applicationId: string, client: Prisma.TransactionClient = db) {
  await client.managerReview.updateMany({ where: { applicationId, isLatest: true, status: { not: "PENDING" }, handledAt: null }, data: { handledAt: new Date() } });
  // والدعوة التي جهزتها الأتمتة لم تعد مطلوبة
  await client.automationRun.deleteMany({ where: { applicationId, ruleKey: "invite_accepted", status: { in: ["SUGGESTED", "SCHEDULED"] } } });
}

/** رأي المدير المباشر. لا ينقل المرشح ولا يرفضه: القرار التالي لفريق التوظيف */
export async function decideReview(user: CurrentUser, reviewId: string, accept: boolean, comment: string | null): Promise<boolean> {
  const review = await db.managerReview.findFirst({ where: { AND: [{ id: reviewId }, pendingReviewsWhere(user.id)] }, select: { applicationId: true, createdAt: true } });
  if (!review) return false;
  const decided = await inTransaction(async (tx) => {
    // القفل نفسه في إنشاء الدعوة والمقابلة، فلا تفوتنا خطوة اتُّخذت الآن
    await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${review.applicationId} FOR UPDATE`;
    const since = { gte: review.createdAt };
    // سبق الفريق رأي المدير بدعوة أو مقابلة، فلا تُقترح ثانية
    const acted = accept
      ? await tx.application.count({
          where: { id: review.applicationId, OR: [{ invites: { some: { createdAt: since, status: { not: "CANCELLED" } } } }, { interviews: { some: { createdAt: since, status: { not: "CANCELLED" } } } }] },
        })
      : 0;
    const now = new Date();
    const claimed = await tx.managerReview.updateMany({
      where: { AND: [{ id: reviewId }, pendingReviewsWhere(user.id)] },
      data: { status: accept ? "ACCEPTED" : "DECLINED", comment, decidedById: user.id, decidedAt: now, handledAt: acted ? now : null },
    });
    return claimed.count === 1;
  });
  if (!decided) return false;
  await logActivity({ actorId: user.id, action: accept ? "review.accepted" : "review.declined", entityType: "Application", entityId: review.applicationId });
  await notifyReviewDecided(reviewId);
  return true;
}
