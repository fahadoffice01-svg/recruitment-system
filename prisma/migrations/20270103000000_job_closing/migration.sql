-- CreateEnum
CREATE TYPE "ClosureReason" AS ENUM ('FILLED', 'EXPIRED', 'ENOUGH_APPLICANTS', 'CANCELLED');

-- CreateTable
CREATE TABLE "JobClosing" (
    "jobId" TEXT NOT NULL,
    "reason" "ClosureReason",
    "note" TEXT,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT,
    "reportedAt" TIMESTAMP(3),

    CONSTRAINT "JobClosing_pkey" PRIMARY KEY ("jobId")
);

-- CreateTable
CREATE TABLE "JobArchive" (
    "jobId" TEXT NOT NULL,
    "tally" JSONB NOT NULL,

    CONSTRAINT "JobArchive_pkey" PRIMARY KEY ("jobId")
);

-- CreateIndex
CREATE INDEX "JobClosing_reportedAt_closedAt_idx" ON "JobClosing"("reportedAt", "closedAt");

-- AddForeignKey
ALTER TABLE "JobClosing" ADD CONSTRAINT "JobClosing_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobClosing" ADD CONSTRAINT "JobClosing_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobArchive" ADD CONSTRAINT "JobArchive_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- الوظائف المغلقة قبل هذا الإصدار: السبب من سجل الأتمتة إن أُغلقت بها، وإلا فغير مسجل. ولا يُرسل عنها بريد
INSERT INTO "JobClosing" ("jobId", "reason", "closedAt", "closedById", "reportedAt")
SELECT j."id",
       CASE WHEN l."action" = 'job.auto_closed' AND l."metadata"->>'rule' = 'job_filled' THEN 'FILLED'::"ClosureReason"
            WHEN l."action" = 'job.auto_closed' AND l."metadata"->>'rule' = 'job_expired' THEN 'EXPIRED'::"ClosureReason" END,
       COALESCE(l."createdAt", j."updatedAt"), l."actorId", CURRENT_TIMESTAMP
FROM "Job" j
LEFT JOIN LATERAL (
  SELECT "action", "metadata", "createdAt", "actorId" FROM "ActivityLog"
  WHERE "entityType" = 'Job' AND "entityId" = j."id" AND "action" IN ('job.close', 'job.auto_closed')
  ORDER BY "createdAt" DESC LIMIT 1
) l ON true
WHERE j."status" = 'CLOSED';
