-- CreateEnum
CREATE TYPE "RequisitionReason" AS ENUM ('NEW', 'REPLACEMENT');

-- AlterEnum
ALTER TYPE "JobStatus" ADD VALUE 'REQUESTED' BEFORE 'DRAFT';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "requireRequisition" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "recruiterId" TEXT;

-- CreateTable
CREATE TABLE "Requisition" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "reason" "RequisitionReason" NOT NULL,
    "justification" TEXT NOT NULL,
    "neededBy" DATE NOT NULL,
    "approvedTerms" JSONB,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Requisition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Requisition_jobId_key" ON "Requisition"("jobId");

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_recruiterId_fkey" FOREIGN KEY ("recruiterId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Requisition" ADD CONSTRAINT "Requisition_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- من أنشأ الوظيفة القائمة هو المسؤول عنها. SQL مباشر فلا يتغير updatedAt، ولا تعيد الأنظمة المتصلة قراءة كل الوظائف
UPDATE "Job" SET "recruiterId" = "createdById" WHERE "createdById" IS NOT NULL;
