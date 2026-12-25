import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import { canEditJobs } from "@/lib/roles";

export const APP_TIMEZONE = process.env.APP_TIMEZONE || "Asia/Riyadh";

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

/**
 * تحويل وقت محلي بتوقيت الشركة (من حقل datetime-local) إلى لحظة UTC.
 * يعمل مع أي منطقة زمنية دون مكتبات إضافية.
 */
export function zonedLocalToUtc(local: string, timeZone = APP_TIMEZONE): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const offset = tzOffsetMs(new Date(asUtc), timeZone);
  const result = new Date(asUtc - offset);
  // تصحيح عند تغيّر التوقيت الصيفي بين التقديرين
  const offset2 = tzOffsetMs(result, timeZone);
  return offset2 === offset ? result : new Date(asUtc - offset2);
}

/** آخر ثانية من اليوم بتوقيت الشركة */
export function endOfZonedDay(day: string, timeZone = APP_TIMEZONE): Date | null {
  const lastMinute = zonedLocalToUtc(`${day}T23:59`, timeZone);
  return lastMinute && new Date(lastMinute.getTime() + 59_000);
}

/** قيمة datetime-local بتوقيت الشركة للحظة معينة */
export function utcToZonedLocal(date: Date, timeZone = APP_TIMEZONE): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

function tzOffsetMs(date: Date, timeZone: string) {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}
