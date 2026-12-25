import "server-only";
import { logActivity } from "@/lib/activity";
import { closeInvites } from "@/lib/interviews";
import { markReviewHandled } from "@/lib/manager-review";
import { hasMissingBefore } from "@/lib/requirements";
import { inTransaction } from "@/lib/transaction";
import type { Prisma } from "@/generated/prisma/client";

type TargetStage = { id: string; jobId: string; kind: string; order: number };

/** نقل طلب واحد داخل معاملة. false يعني أن على المعاملة أن تتراجع */
export async function moveIn(tx: Prisma.TransactionClient, id: string, stage: TargetStage, from?: string): Promise<false | { from: string | null }> {
  // القراءة بعد القفل، فلا يُحسب التقدم رجوعًا إن نقله زميل الآن
  await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${id} FOR UPDATE`;
  const app = await tx.application.findUnique({ where: { id }, select: { stageId: true, stage: { select: { order: true } } } });
  const { count } = await tx.application.updateMany({
    where: { id, jobId: stage.jobId, status: "ACTIVE", ...(from ? { stageId: from } : { OR: [{ stageId: null }, { stageId: { not: stage.id } }] }) },
    data: { stageId: stage.id, stageEnteredAt: new Date() },
  });
  if (count !== 1) return false;
  // الرجوع إلى مرحلة سابقة لا يحتاج اكتمال شيء
  if (stage.order > (app?.stage?.order ?? 0) && (await hasMissingBefore(tx, id, stage.jobId, stage.order))) return false;
  await markReviewHandled(id, tx);
  if (stage.kind === "OFFER") await closeInvites(tx, id);
  return { from: app?.stageId ?? null };
}

/** ينقل الطلبات النشطة إلى مرحلة في وظيفتها ويعيد من نُقل فعلًا. من ينقصه بند إلزامي لا يتقدم. from يحصر النقل فيمن بقي في مرحلته */
export async function moveApplications(actorId: string, ids: string[], stage: TargetStage, from?: string): Promise<string[]> {
  const moved: string[] = [];
  for (const id of ids) {
    let previous: string | null = null;
    const done = await inTransaction(async (tx) => {
      const result = await moveIn(tx, id, stage, from);
      if (result) previous = result.from;
      return !!result;
    });
    if (!done) continue;
    await logActivity({ actorId, action: "application.stage_changed", entityType: "Application", entityId: id, metadata: { from: previous, to: stage.id } });
    moved.push(id);
  }
  return moved;
}
