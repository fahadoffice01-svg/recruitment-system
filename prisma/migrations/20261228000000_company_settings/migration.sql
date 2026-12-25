-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "stageTemplateId" TEXT;

-- AlterTable
ALTER TABLE "StageTemplate" ADD COLUMN     "companyId" TEXT;

-- AlterTable
ALTER TABLE "AvailabilityWindow" ADD COLUMN     "companyId" TEXT;

-- AlterTable
ALTER TABLE "CustomRule" ADD COLUMN     "companyId" TEXT;

-- AlterTable
ALTER TABLE "ApprovalPolicy" ADD COLUMN     "companyId" TEXT;

-- CreateTable
CREATE TABLE "CompanyAutomationRule" (
    "companyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "mode" "AutomationMode" NOT NULL,
    "params" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyAutomationRule_pkey" PRIMARY KEY ("companyId","key")
);

-- CreateTable
CREATE TABLE "CompanyEmailTemplate" (
    "companyId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "subjectAr" TEXT NOT NULL,
    "subjectEn" TEXT NOT NULL,
    "bodyAr" TEXT NOT NULL,
    "bodyEn" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyEmailTemplate_pkey" PRIMARY KEY ("companyId","event")
);

-- CreateIndex
CREATE INDEX "StageTemplate_companyId_idx" ON "StageTemplate"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "AvailabilityWindow_companyId_weekday_key" ON "AvailabilityWindow"("companyId", "weekday");

-- CreateIndex
CREATE INDEX "CustomRule_companyId_idx" ON "CustomRule"("companyId");

-- AddForeignKey
ALTER TABLE "Company" ADD CONSTRAINT "Company_stageTemplateId_fkey" FOREIGN KEY ("stageTemplateId") REFERENCES "StageTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StageTemplate" ADD CONSTRAINT "StageTemplate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AvailabilityWindow" ADD CONSTRAINT "AvailabilityWindow_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyAutomationRule" ADD CONSTRAINT "CompanyAutomationRule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomRule" ADD CONSTRAINT "CustomRule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalPolicy" ADD CONSTRAINT "ApprovalPolicy_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyEmailTemplate" ADD CONSTRAINT "CompanyEmailTemplate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- أوقات المجموعة وحدها: يوم واحد لكل صف. الفهرس السابق كان يمنع شركة من يوم حددته المجموعة
DROP INDEX "AvailabilityWindow_company_weekday_key";
CREATE UNIQUE INDEX "AvailabilityWindow_company_weekday_key" ON "AvailabilityWindow"("weekday") WHERE "userId" IS NULL AND "companyId" IS NULL;
