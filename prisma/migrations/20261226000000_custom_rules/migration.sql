-- CreateEnum
CREATE TYPE "CustomRuleEvent" AS ENUM ('APPLICATION_RECEIVED', 'STAGE_ENTERED', 'STAGE_WAITING', 'REVIEW_ACCEPTED', 'FEEDBACK_COMPLETE');

-- CreateEnum
CREATE TYPE "CustomRuleAction" AS ENUM ('NOTIFY_TEAM', 'REQUEST_REVIEW', 'MOVE_NEXT', 'ADD_TAG');

-- AlterTable
ALTER TABLE "AutomationRun" ADD COLUMN     "customRuleId" TEXT;

-- CreateTable
CREATE TABLE "CustomRule" (
    "id" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "event" "CustomRuleEvent" NOT NULL,
    "waitDays" INTEGER,
    "conditions" JSONB NOT NULL,
    "action" "CustomRuleAction" NOT NULL,
    "tag" TEXT,
    "mode" "AutomationMode" NOT NULL DEFAULT 'SUGGEST',
    "active" BOOLEAN NOT NULL DEFAULT false,
    "since" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AutomationRun_customRuleId_idx" ON "AutomationRun"("customRuleId");

-- AddForeignKey
ALTER TABLE "CustomRule" ADD CONSTRAINT "CustomRule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_customRuleId_fkey" FOREIGN KEY ("customRuleId") REFERENCES "CustomRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

