import "server-only";
import { logActivity } from "@/lib/activity";
import { closeInvites } from "@/lib/interviews";
import { markReviewHandled } from "@/lib/manager-review";
import { hasMissingBefore } from "@/lib/requirements";
import { inTransaction } from "@/lib/transaction";

/** ينقل الطلبات النشطة إلى مرحلة في وظيفتها ويعيد من نُقل فعلًا. من ينقصه بند إلزامي لا يتقدم. from يحصر النقل فيمن بقي في مرحلته */
export async function moveApplications(actorId: string, ids: string[], stage: { id: string; jobId: string; kind: string; order: number }, from?: string): Promise<string[]> {
  const moved: string[] = [];
  for (const id of ids) {
    let previous: string | null = null;
    const done = await inTransaction(async (tx) => {
      // القراءة بعد القفل، فلا يُحسب التقدم رجوعًا إن نقله زميل الآن
      await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${id} FOR UPDATE`;
      const app = await tx.application.findUnique({ where: { id }, select: { stageId: true, stage: { select: { order: true } } } });
      previous = app?.stageId ?? null;
      const { count } = await tx.application.updateMany({
        where: { id, jobId: stage.jobId, status: "ACTIVE", ...(from ? { stageId: from } : { OR: [{ stageId: null }, { stageId: { not: stage.id } }] }) },
        data: { stageId: stage.id, stageEnteredAt: new Date() },
      });
      if (count !== 1) return false;
      // الرجوع إلى مرحلة سابقة لا يحتاج اكتمال شيء
      if (stage.order > (app?.stage?.order ?? 0) && (await hasMissingBefore(tx, id, stage.jobId, stage.order))) return false;
      await markReviewHandled(id, tx);
      if (stage.kind === "OFFER") await closeInvites(tx, id);
      return true;
    });
    if (!done) continue;
    await logActivity({ actorId, action: "application.stage_changed", entityType: "Application", entityId: id, metadata: { from: previous, to: stage.id } });
    moved.push(id);
  }
  return moved;
}
