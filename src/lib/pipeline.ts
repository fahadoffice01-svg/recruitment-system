import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import { canEditJobs } from "@/lib/roles";

export { APP_TIMEZONE, endOfZonedDay, utcToZonedLocal, zonedLocalToUtc } from "@/lib/zoned-time";

/** أسباب الرفض الداخلية؛ لا تظهر للمتقدم إلا سبب الاستبعاد التلقائي */
export const REJECTION_REASONS = [
  "notQualified",
  "experience",
  "salary",
  "culture",
  "positionFilled",
  "other",
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

/**
 * مستوى وصول الموظف إلى طلب:
 * "full" لفريق التوظيف، و"interviewer" للمقيّم المسند إلى إحدى مقابلات الطلب فقط.
 */
export async function applicationAccess(
  user: CurrentUser,
  applicationId: string,
): Promise<"full" | "interviewer" | null> {
  if (canEditJobs(user.role)) return "full";
  if (user.role !== "INTERVIEWER") return null;
  const assigned = await db.interviewerOnInterview.findFirst({
    where: { userId: user.id, interview: { applicationId } },
    select: { interviewId: true },
  });
  if (assigned) return "interviewer";
  // المدير المباشر يرى من أُرسل إليه فقط، لا كل المتقدمين
  const reviewed = await db.managerReview.findFirst({
    where: { application: { id: applicationId, job: { hiringManagerId: user.id } } },
    select: { id: true },
  });
  return reviewed ? "interviewer" : null;
}

/** هل المستخدم مقيّم مسند إلى مقابلة، أو مدير مباشر أُرسل إليه المرشح، ضمن طلب يحمل هذه السيرة */
export async function interviewerCanSeeResume(userId: string, resumeId: string) {
  const found = await db.application.findFirst({
    where: {
      resumeId,
      OR: [{ interviews: { some: { interviewers: { some: { userId } } } } }, { managerReviews: { some: {} }, job: { hiringManagerId: userId } }],
    },
    select: { id: true },
  });
  return !!found;
}
