import "server-only";
import { logActivity } from "@/lib/activity";
import { notifyCandidateMessage, notifyTeamMessage } from "@/lib/notify";
import { db } from "@/lib/db";
import { MESSAGE_MAX, fillMessage, openToMessages, type MessageVars } from "@/lib/message-rules";
import type { CurrentUser } from "@/lib/dal";
import type { Prisma } from "@/generated/prisma/client";

const clean = (raw: FormDataEntryValue | null) => String(raw ?? "").replace(/\r\n/g, "\n").trim();

/** نص الرسالة بعد التنظيف، أو null إن كان فارغًا أو أطول من الحد */
export function messageBody(formData: FormData): string | null {
  const body = clean(formData.get("message"));
  return body && body.length <= MESSAGE_MAX ? body : null;
}

/** يقفل الطلب ويتأكد أنه مفتوح للمراسلة، فلا تُكتب رسالة بعد إغلاقه ولا تتداخل رسالتان */
async function lockOpen(tx: Prisma.TransactionClient, applicationId: string) {
  const [app] = await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
  return !!app && openToMessages(app.status);
}

const waiting = (applicationId: string, seen?: Date) => ({ applicationId, fromCandidate: true, handledAt: null, ...(seen ? { createdAt: { lte: seen } } : {}) }) satisfies Prisma.MessageWhereInput;

const recipient = {
  profile: { select: { user: { select: { name: true, email: true, locale: true } } } },
  job: { select: { titleAr: true, titleEn: true, company: { select: { nameAr: true, nameEn: true } } } },
} satisfies Prisma.ApplicationSelect;

/** اسم المرشح ووظيفته وشركتها بلغته */
export function messageVars({ profile: { user }, job }: Prisma.ApplicationGetPayload<{ select: typeof recipient }>): MessageVars {
  const ar = user.locale === "ar";
  return { name: user.name ?? user.email, job: ar ? job.titleAr : job.titleEn, company: ar ? job.company.nameAr : job.company.nameEn };
}

/** قوالب المجموعة، ومعها قوالب الشركة إن حُددت */
export const messageTemplates = (companyId: string | null | undefined) =>
  db.messageTemplate.findMany({ where: { OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] }, orderBy: { createdAt: "asc" } });

/**
 * قالب أُرسل دون تعديل: نصه بلغتيه، فيصل كل مرشح بلغته. null إن عُدّل أو لم يُدرج قالب،
 * و"changed" إن تغيّر القالب أو حُذف بعد فتح الصفحة
 */
export async function untouchedTemplate(user: Pick<CurrentUser, "companyId">, formData: FormData, body: string) {
  const id = String(formData.get("messageTemplateId") ?? "");
  if (!id || body !== clean(formData.get("messageTemplateText"))) return null;
  const row = await db.messageTemplate.findFirst({ where: { id, ...(user.companyId ? { OR: [{ companyId: null }, { companyId: user.companyId }] } : {}) } });
  return row && (body === row.bodyAr || body === row.bodyEn) ? { ar: row.bodyAr, en: row.bodyEn } : "changed";
}

/**
 * رسالة من فريق التوظيف. seen وقت آخر رسالة رآها الكاتب: ما قبلها صار مجابًا، وما وصل بعدها يبقى في الانتظار.
 * بلا seen (رسالة جماعية) لا تُعدّ ردًا على أحد. ونص بلغتين يصل بلغة المرشح
 */
export async function sendToCandidate(actorId: string, applicationId: string, text: string | Record<"ar" | "en", string>, seen?: Date | null): Promise<boolean> {
  const to = await db.application.findUnique({ where: { id: applicationId }, select: recipient });
  if (!to) return false;
  const body = fillMessage(typeof text === "string" ? text : text[to.profile.user.locale], messageVars(to));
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
