import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import { can, isStaff } from "@/lib/roles";
import { applicationScope } from "@/lib/scope";
import { isPooledResume } from "@/lib/talent-pool";

export { APP_TIMEZONE, endOfZonedDay, utcToZonedLocal, zonedLocalToUtc } from "@/lib/zoned-time";

/** أسباب الرفض الداخلية؛ لا تظهر للمتقدم إلا سبب الاستبعاد التلقائي */
export const REJECTION_REASONS = [
  "notQualified",
  "experience",
  "salary",
  "culture",
  "positionFilled",
  "positionCancelled",
  "other",
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

/**
 * مستوى وصول الموظف إلى طلب:
 * "full" لفريق توظيف الشركة التي تتبعها الوظيفة، و"view" لمن يطّلع عليها دون إجراء، و"interviewer" لمن أُسندت إليه إحدى مقابلات الطلب فقط.
 */
export async function applicationAccess(
  user: CurrentUser,
  applicationId: string,
): Promise<"full" | "view" | "interviewer" | null> {
  if (await seesApplication(user, applicationId)) return can(user, "candidates.manage") ? "full" : "view";
  if (!isStaff(user.role)) return null;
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

/** هل يطّلع المستخدم على المرشحين والطلب ضمن نطاقه */
export async function seesApplication(user: CurrentUser, applicationId: string): Promise<boolean> {
  if (!can(user, "candidates.view")) return false;
  return !user.companyId || (await db.application.count({ where: { id: applicationId, ...applicationScope(user) } })) > 0;
}

/** سيرة قُدّم بها على وظيفة ضمن نطاق من يطّلع على المرشحين، أو وافق صاحبها على بنك المواهب لشركة فريق التوظيف، أو أُسند إلى هذا الموظف */
export async function staffCanSeeResume(user: CurrentUser, resumeId: string): Promise<boolean> {
  if (can(user, "candidates.view") && (!user.companyId || (await db.application.count({ where: { resumeId, ...applicationScope(user) } })) > 0)) return true;
  if (can(user, "candidates.manage") && (await isPooledResume(user, resumeId))) return true;
  return isStaff(user.role) && interviewerCanSeeResume(user.id, resumeId);
}

/** هل المستخدم مقيّم مسند إلى مقابلة، أو مدير مباشر أُرسل إليه المرشح، ضمن طلب يحمل هذه السيرة */
async function interviewerCanSeeResume(userId: string, resumeId: string) {
  const found = await db.application.findFirst({
    where: {
      resumeId,
      OR: [{ interviews: { some: { interviewers: { some: { userId } } } } }, { managerReviews: { some: {} }, job: { hiringManagerId: userId } }],
    },
    select: { id: true },
  });
  return !!found;
}
