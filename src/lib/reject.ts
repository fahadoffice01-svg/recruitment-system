import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { notifyInterview, notifyRejected } from "@/lib/notify";
import type { Prisma } from "@/generated/prisma/client";
import type { RejectionReason } from "@/lib/pipeline";

const OPEN = ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] as const;

/**
 * رفض طلب واحد بكل آثاره: إلغاء المقابلات القادمة، والسجل، والرسائل.
 * يعيد false إن لم يعد الطلب نشطًا، فلا تُرسل رسالة رفض مرتين، أو لم يعد يطابق شرط onlyIf.
 */
export async function rejectApplication(actorId: string, id: string, reason: RejectionReason, note?: string, onlyIf?: Prisma.ApplicationWhereInput): Promise<boolean> {
  const cancelled = await db.$transaction(async (tx) => {
    if (onlyIf) {
      // القفل ينتظر أي عرض يُرسل الآن لهذا المرشح، ثم يُقرأ الشرط بعده
      await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${id} FOR UPDATE`;
      if (!(await tx.application.findFirst({ where: { AND: [{ id }, onlyIf] }, select: { id: true } }))) return null;
    }
    const claimed = await tx.application.updateMany({
      where: { id, status: "ACTIVE" },
      data: { status: "REJECTED", rejectionReason: reason, closedAt: new Date() },
    });
    if (claimed.count !== 1) return null;
    if (note) await tx.note.create({ data: { applicationId: id, authorId: actorId, body: note } });
    const open = await tx.interview.findMany({ where: { applicationId: id, status: { in: [...OPEN] } }, select: { id: true } });
    await tx.interview.updateMany({ where: { id: { in: open.map((i) => i.id) } }, data: { status: "CANCELLED" } });
    return open;
  });
  if (!cancelled) return false;

  await logActivity({ actorId, action: "application.rejected", entityType: "Application", entityId: id, metadata: { reason } });
  // المتقدم يتلقى رسالة رفض لطيفة، والمقيّمون يُبلَّغون بإلغاء مقابلاتهم
  await notifyRejected(id);
  for (const iv of cancelled) await notifyInterview(iv.id, "interview.cancelled", { candidate: false });
  return true;
}
