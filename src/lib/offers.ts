import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { loadHolidays, loadHours, ruleFor } from "@/lib/company-settings";
import { notifyOffer } from "@/lib/notify";
import { inTransaction } from "@/lib/transaction";
import { endOfWorkingDay } from "@/lib/zoned-time";
import type { Prisma } from "@/generated/prisma/client";

/** آخر وقت لقبول عرض يُرسل الآن: أيام عمل شركة الوظيفة من أوقاتها الأسبوعية، عدا إجازاتها. فارغ إن أوقفت صلاحية العروض */
export async function offerExpiry(tx: Prisma.TransactionClient, companyId: string, now: Date): Promise<Date | null> {
  const { mode, params } = await ruleFor("offer_expiry", companyId, tx);
  return mode === "OFF" ? null : workingDaysFrom(tx, companyId, params.validDays, now);
}

async function workingDaysFrom(tx: Prisma.TransactionClient, companyId: string, days: number, now: Date) {
  const [hoursOf, holidays] = [await loadHours([companyId], tx), await loadHolidays(tx)];
  return endOfWorkingDay(now, days, hoursOf(companyId).hours.map((h) => h.weekday), undefined, holidays.closed(companyId));
}

/** عرض أُرسل وما زال المتقدم يستطيع الرد عليه */
export const answerableOffer = (now = new Date()) => ({ status: "SENT", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }) satisfies Prisma.OfferWhereInput;

export const isOfferExpired = (offer: { status: string; expiresAt: Date | null }, now = new Date()) => offer.status === "SENT" && offer.expiresAt !== null && offer.expiresAt <= now;

/** تمديد عرض مُرسل بمدة الصلاحية نفسها من اليوم. الشروط لم تتغير فلا يحتاج اعتمادًا جديدًا */
export async function extendOffer(actorId: string, applicationId: string): Promise<boolean> {
  const now = new Date();
  const app = await db.application.findUnique({ where: { id: applicationId }, select: { job: { select: { companyId: true } } } });
  if (!app) return false;
  const { companyId } = app.job;
  const { params } = await ruleFor("offer_expiry", companyId);
  const expiresAt = await workingDaysFrom(db, companyId, params.validDays, now);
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
