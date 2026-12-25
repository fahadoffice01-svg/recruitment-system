import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { closeInvites } from "@/lib/interviews";
import { markReviewHandled } from "@/lib/manager-review";

/** ينقل الطلبات النشطة إلى مرحلة في وظيفتها ويعيد من نُقل فعلًا. from يحصر النقل فيمن بقي في مرحلته */
export async function moveApplications(actorId: string, ids: string[], stage: { id: string; jobId: string; kind: string }, from?: string): Promise<string[]> {
  const moved: string[] = [];
  for (const id of ids) {
    const app = await db.application.findUnique({ where: { id }, select: { stageId: true } });
    const { count } = await db.application.updateMany({
      where: { id, jobId: stage.jobId, status: "ACTIVE", ...(from ? { stageId: from } : { OR: [{ stageId: null }, { stageId: { not: stage.id } }] }) },
      data: { stageId: stage.id, stageEnteredAt: new Date() },
    });
    if (count !== 1) continue;
    await markReviewHandled(id);
    if (stage.kind === "OFFER") await closeInvites(db, id);
    await logActivity({ actorId, action: "application.stage_changed", entityType: "Application", entityId: id, metadata: { from: app?.stageId ?? null, to: stage.id } });
    moved.push(id);
  }
  return moved;
}
