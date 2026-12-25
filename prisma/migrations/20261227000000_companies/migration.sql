-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- كل ما في النظام اليوم يتبع شركة واحدة. إن حُدد COMPANY_NAME ينقله seed إلى اسمها أول مرة
INSERT INTO "Company" ("id", "nameAr", "nameEn", "updatedAt") VALUES ('company_default', 'نظام التوظيف', 'Recruitment', CURRENT_TIMESTAMP);

-- AlterTable
ALTER TABLE "User" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Department" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Job" ADD COLUMN "companyId" TEXT;
UPDATE "Department" SET "companyId" = 'company_default';
UPDATE "Job" SET "companyId" = 'company_default';
ALTER TABLE "Department" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "Job" ALTER COLUMN "companyId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "Department_companyId_idx" ON "Department"("companyId");

-- CreateIndex
CREATE INDEX "Job_companyId_idx" ON "Job"("companyId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

