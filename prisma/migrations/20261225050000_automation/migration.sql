-- CreateEnum
CREATE TYPE "AutomationMode" AS ENUM ('OFF', 'SUGGEST', 'DELAYED', 'AUTO');

-- CreateEnum
CREATE TYPE "AutomationRunStatus" AS ENUM ('SUGGESTED', 'SCHEDULED', 'DONE', 'DISMISSED');

-- AlterEnum
ALTER TYPE "JobStatus" ADD VALUE 'SCHEDULED';

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "openings" INTEGER,
ADD COLUMN     "publishAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AutomationRule" (
    "key" TEXT NOT NULL,
    "mode" "AutomationMode" NOT NULL,
    "params" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutomationRule_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AutomationControl" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutomationControl_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" "AutomationRunStatus" NOT NULL,
    "runAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRun_dedupeKey_key" ON "AutomationRun"("dedupeKey");

-- CreateIndex
CREATE INDEX "AutomationRun_status_runAt_idx" ON "AutomationRun"("status", "runAt");

-- CreateIndex
CREATE INDEX "AutomationRun_jobId_idx" ON "AutomationRun"("jobId");

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

