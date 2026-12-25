-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "logo" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Company_logo_key" ON "Company"("logo");

