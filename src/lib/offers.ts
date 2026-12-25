import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { ruleConfig } from "@/lib/automation-rules";
import { notifyOffer } from "@/lib/notify";
import { inTransaction } from "@/lib/transaction";
import { endOfWorkingDay } from "@/lib/zoned-time";
import type { Prisma } from "@/generated/prisma/client";

/** آخر وقت لقبول عرض يُرسل الآن: أيام عمل الشركة من أوقاتها الأسبوعية. فارغ إن أوقفت الشركة صلاحية العروض */
export async function offerExpiry(tx: Prisma.TransactionClient, now: Date): Promise<Date | null> {
  const { mode, params } = ruleConfig("offer_expiry", await tx.automationRule.findUnique({ where: { key: "offer_expiry" } }));
  return mode === "OFF" ? null : workingDaysFrom(tx, params.validDays, now);
}

async function workingDaysFrom(tx: Prisma.TransactionClient, days: number, now: Date) {
  const hours = await tx.availabilityWindow.findMany({ where: { userId: null }, select: { weekday: true } });
  return endOfWorkingDay(now, days, hours.map((h) => h.weekday));
}

/** عرض أُرسل وما زال المتقدم يستطيع الرد عليه */
export const answerableOffer = (now = new Date()) => ({ status: "SENT", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }) satisfies Prisma.OfferWhereInput;

export const isOfferExpired = (offer: { status: string; expiresAt: Date | null }, now = new Date()) => offer.status === "SENT" && offer.expiresAt !== null && offer.expiresAt <= now;

/** تمديد عرض مُرسل بمدة الصلاحية نفسها من اليوم. الشروط لم تتغير فلا يحتاج اعتمادًا جديدًا */
export async function extendOffer(actorId: string, applicationId: string): Promise<boolean> {
  const now = new Date();
  const { params } = ruleConfig("offer_expiry", await db.automationRule.findUnique({ where: { key: "offer_expiry" } }));
  const expiresAt = await workingDaysFrom(db, params.validDays, now);
  // ضغطتان، أو تمديد لا يضيف وقتًا، لا يرسلان بريدًا ثانيًا
  const extended = await inTransaction(async (tx) => {
    // القفل نفسه في تجهيز عرض معدّل، فلا يُبلّغ المتقدم بتمديد عرض سُحب
    await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
    const { count } = await tx.offer.updateMany({
      where: { applicationId, status: "SENT", expiresAt: { lt: expiresAt }, application: { status: "ACTIVE" } },
      data: { expiresAt },
    });
    return count === 1;
  });
  if (!extended) return false;
  await logActivity({ actorId, action: "offer.extended", entityType: "Application", entityId: applicationId, metadata: { expiresAt: expiresAt.toISOString() } });
  await notifyOffer(applicationId, "offer.extended");
  return true;
}
