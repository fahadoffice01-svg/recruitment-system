-- AlterTable
ALTER TABLE "InterviewFeedback" ADD COLUMN     "addendum" TEXT,
ADD COLUMN     "addendumAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "JobCriterion" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "JobCriterion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedbackScore" (
    "id" TEXT NOT NULL,
    "feedbackId" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "score" INTEGER,

    CONSTRAINT "FeedbackScore_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JobCriterion_jobId_idx" ON "JobCriterion"("jobId");

-- CreateIndex
CREATE INDEX "FeedbackScore_feedbackId_idx" ON "FeedbackScore"("feedbackId");

-- AddForeignKey
ALTER TABLE "JobCriterion" ADD CONSTRAINT "JobCriterion_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedbackScore" ADD CONSTRAINT "FeedbackScore_feedbackId_fkey" FOREIGN KEY ("feedbackId") REFERENCES "InterviewFeedback"("id") ON DELETE CASCADE ON UPDATE CASCADE;

