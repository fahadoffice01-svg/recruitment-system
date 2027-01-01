import "server-only";
import { logActivity } from "@/lib/activity";
import { notifyCandidateMessage, notifyTeamMessage } from "@/lib/notify";
import { db } from "@/lib/db";
import { MESSAGE_MAX, openToMessages } from "@/lib/message-rules";
import type { Prisma } from "@/generated/prisma/client";

/** نص الرسالة بعد التنظيف، أو null إن كان فارغًا أو أطول من الحد */
export function messageBody(formData: FormData): string | null {
  const body = String(formData.get("message") ?? "").replace(/\r\n/g, "\n").trim();
  return body && body.length <= MESSAGE_MAX ? body : null;
}

/** يقفل الطلب ويتأكد أنه مفتوح للمراسلة، فلا تُكتب رسالة بعد إغلاقه ولا تتداخل رسالتان */
async function lockOpen(tx: Prisma.TransactionClient, applicationId: string) {
  const [app] = await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
  return !!app && openToMessages(app.status);
}

const waiting = (applicationId: string, seen?: Date) => ({ applicationId, fromCandidate: true, handledAt: null, ...(seen ? { createdAt: { lte: seen } } : {}) }) satisfies Prisma.MessageWhereInput;

/**
 * رسالة من فريق التوظيف. seen وقت آخر رسالة رآها الكاتب: ما قبلها صار مجابًا، وما وصل بعدها يبقى في الانتظار.
 * بلا seen (رسالة جماعية) لا تُعدّ ردًا على أحد
 */
export async function sendToCandidate(actorId: string, applicationId: string, body: string, seen?: Date | null): Promise<boolean> {
  const id = await db.$transaction(async (tx) => {
    if (!(await lockOpen(tx, applicationId))) return null;
    if (seen) await tx.message.updateMany({ where: waiting(applicationId, seen), data: { handledAt: new Date() } });
    return (await tx.message.create({ data: { applicationId, authorId: actorId, body }, select: { id: true } })).id;
  });
  if (!id) return false;
  await logActivity({ actorId, action: "message.sent", entityType: "Application", entityId: applicationId });
  await notifyCandidateMessage(id);
  return true;
}

/** رد المتقدم. يبدأ فريق التوظيف المراسلة، ويُنبَّه مرة واحدة حتى يرد */
export async function replyFromCandidate(profileId: string, applicationId: string, body: string): Promise<boolean> {
  const first = await db.$transaction(async (tx) => {
    if (!(await tx.application.count({ where: { id: applicationId, profileId } })) || !(await lockOpen(tx, applicationId))) return null;
    if (!(await tx.message.count({ where: { applicationId, fromCandidate: false } }))) return null;
    const pending = await tx.message.count({ where: waiting(applicationId) });
    await tx.message.create({ data: { applicationId, fromCandidate: true, body } });
    return pending === 0;
  });
  if (first === null) return false;
  if (first) await notifyTeamMessage(applicationId);
  return true;
}

/** رسالة المتقدم لا تحتاج ردًا */
export async function closeMessages(actorId: string, applicationId: string, seen: Date): Promise<void> {
  const { count } = await db.message.updateMany({ where: waiting(applicationId, seen), data: { handledAt: new Date() } });
  if (count) await logActivity({ actorId, action: "message.handled", entityType: "Application", entityId: applicationId });
}
