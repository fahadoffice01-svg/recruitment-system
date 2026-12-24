-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "stageEnteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "passwordChangedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Application_status_stageEnteredAt_idx" ON "Application"("status", "stageEnteredAt");


-- الطلبات الحالية: آخر نقل مرحلة أو إعادة فتح مسجل، وإلا وقت التقديم
UPDATE "Application" a SET "stageEnteredAt" = COALESCE(
  (SELECT max(l."createdAt") FROM "ActivityLog" l
   WHERE (l."entityType" = 'Application' AND l."entityId" = a."id"
          AND l."action" IN ('application.stage_changed', 'application.reopened', 'application.hired', 'offer.sent', 'offer.accepted'))
      -- جدولة المقابلة تنقل المرشح تلقائيًا وتُسجل على المقابلة لا على الطلب
      OR (l."entityType" = 'Interview' AND l."action" = 'interview.scheduled' AND l."metadata"->>'applicationId' = a."id")),
  a."submittedAt");
