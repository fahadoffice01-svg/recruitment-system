-- CreateEnum
CREATE TYPE "RequirementType" AS ENUM ('DOCUMENT', 'CHECK');

-- CreateEnum
CREATE TYPE "RequirementStatus" AS ENUM ('SUBMITTED', 'ACCEPTED', 'REJECTED', 'WAIVED');

-- AlterTable
ALTER TABLE "StageTemplateStage" ADD COLUMN     "requirements" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "StageRequirement" (
    "id" TEXT NOT NULL,
    "stageId" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "type" "RequirementType" NOT NULL,
    "mandatory" BOOLEAN NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "StageRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationRequirement" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "status" "RequirementStatus" NOT NULL,
    "comment" TEXT,
    "fileName" TEXT,
    "storageKey" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StageRequirement_stageId_order_key" ON "StageRequirement"("stageId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationRequirement_storageKey_key" ON "ApplicationRequirement"("storageKey");

-- CreateIndex
CREATE INDEX "ApplicationRequirement_status_idx" ON "ApplicationRequirement"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationRequirement_applicationId_requirementId_key" ON "ApplicationRequirement"("applicationId", "requirementId");

-- AddForeignKey
ALTER TABLE "StageRequirement" ADD CONSTRAINT "StageRequirement_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "PipelineStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRequirement" ADD CONSTRAINT "ApplicationRequirement_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRequirement" ADD CONSTRAINT "ApplicationRequirement_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "StageRequirement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRequirement" ADD CONSTRAINT "ApplicationRequirement_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- AlterTable
ALTER TABLE "Application" ADD COLUMN "closedAt" TIMESTAMP(3);
UPDATE "Application" SET "closedAt" = "updatedAt" WHERE "status" IN ('REJECTED', 'WITHDRAWN');
