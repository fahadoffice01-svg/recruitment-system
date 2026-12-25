import "server-only";
import { screeningScore } from "@/lib/screening";
import type { Prisma } from "@/generated/prisma/client";

/** يحسب نقاط كل طلبات الوظيفة من إجاباتها بعد تغيّر الأوزان */
export async function rescoreApplications(tx: Prisma.TransactionClient, jobId: string) {
  const questions = new Map((await tx.screeningQuestion.findMany({ where: { jobId, weight: { gt: 0 } } })).map((q) => [q.id, q]));
  if (!questions.size) {
    await tx.$executeRaw`UPDATE "Application" SET "score" = NULL WHERE "jobId" = ${jobId}`;
    return;
  }
  const rows = await tx.screeningAnswer.findMany({ where: { questionId: { in: [...questions.keys()] } }, select: { applicationId: true, questionId: true, value: true } });
  const answers = Map.groupBy(rows, (r) => r.applicationId);
  const ids = [...answers.keys()];
  const scores = ids.map((id) => screeningScore(answers.get(id)!.map((a) => ({ question: questions.get(a.questionId)!, value: a.value }))));
  await tx.$executeRaw`
    UPDATE "Application" a SET "score" = v.score
    FROM unnest(${ids}::text[], ${scores}::int[]) AS v(id, score) WHERE a."id" = v.id`;
}
