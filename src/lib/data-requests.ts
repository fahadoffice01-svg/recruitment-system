import "server-only";
import { db } from "@/lib/db";
import { WARN_DAYS } from "@/lib/data-request-rules";
import { notifyDataRequestStaff } from "@/lib/notify";
import { retentionMonths } from "@/lib/requirements";
import type { Prisma } from "@/generated/prisma/client";

const DAY = 24 * 3600 * 1000;

/** ما يُمحى حين لا تبقى حاجة إلى النص. يبقى النوع والتواريخ والنتيجة */
export const cleared = (now: Date) => ({ requester: null, details: null, reply: null, extensionReason: null, clearedAt: now }) satisfies Prisma.DataRequestUpdateManyMutationInput;

/** قبل حذف الحساب: السجل يبقى إثباتًا بلا أي بيانات عن صاحبه */
export async function clearRequestsOf(tx: Prisma.TransactionClient, profileId: string, now = new Date()) {
  await tx.dataRequest.updateMany({ where: { profileId, outcome: null }, data: { outcome: "ACCOUNT_DELETED", closedAt: now } });
  await tx.dataRequest.updateMany({ where: { profileId }, data: { ...cleared(now) } });
}

/** يومي: تذكير قبل الموعد بأسبوع وعند فواته، ومحو نص الطلبات القديمة المغلقة */
export async function maintainDataRequests(now = new Date()) {
  const remind = async (field: "warnedAt" | "overdueSentAt", where: Prisma.DataRequestWhereInput) => {
    const due = await db.dataRequest.findMany({ where: { AND: [{ outcome: null, [field]: null }, where] }, select: { id: true } });
    for (const { id } of due) {
      const claimed = await db.dataRequest.updateMany({ where: { id, outcome: null, [field]: null }, data: { [field]: now } });
      if (claimed.count !== 1) continue;
      const sent = await notifyDataRequestStaff(id, field === "warnedAt" ? "data_request.due" : "data_request.overdue").catch((error) => {
        console.error("[data-requests] reminder failed", id, error);
        return false;
      });
      // يُعاد غدًا، ولا يوقف غيره
      if (!sent) await db.dataRequest.updateMany({ where: { id }, data: { [field]: null } });
    }
  };
  await remind("overdueSentAt", { dueAt: { lt: now } });
  await remind("warnedAt", { dueAt: { gte: now, lte: new Date(now.getTime() + WARN_DAYS * DAY) } });

  const months = retentionMonths();
  if (!months) return;
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  await db.dataRequest.updateMany({ where: { closedAt: { lt: cutoff }, clearedAt: null }, data: cleared(now) });
}
