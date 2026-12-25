-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "interviewLocation" TEXT,
ADD COLUMN     "interviewMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "interviewType" "InterviewType" NOT NULL DEFAULT 'PHONE',
ADD COLUMN     "interviewUrl" TEXT;

-- AlterTable
ALTER TABLE "JobCriterion" ADD COLUMN     "weight" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "FeedbackScore" ADD COLUMN     "weight" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "AutomationRun" ADD COLUMN     "applicationId" TEXT;

-- CreateIndex
CREATE INDEX "AutomationRun_applicationId_idx" ON "AutomationRun"("applicationId");

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

