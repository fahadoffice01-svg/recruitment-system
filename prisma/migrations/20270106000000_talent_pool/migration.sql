-- CreateEnum
CREATE TYPE "TalentSource" AS ENUM ('APPLICATION', 'ACCOUNT', 'RENEWAL');

-- CreateEnum
CREATE TYPE "TalentEnd" AS ENUM ('WITHDRAWN', 'EXPIRED', 'REPLACED');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "talentPoolMonths" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "TalentConsent" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "companyId" TEXT,
    "companyIds" TEXT[],
    "text" TEXT NOT NULL,
    "source" "TalentSource" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "remindedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endReason" "TalentEnd",

    CONSTRAINT "TalentConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TalentInvite" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "invitedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TalentInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TalentConsent_profileId_createdAt_idx" ON "TalentConsent"("profileId", "createdAt");

-- CreateIndex
CREATE INDEX "TalentConsent_companyId_idx" ON "TalentConsent"("companyId");

-- CreateIndex
CREATE INDEX "TalentConsent_endedAt_expiresAt_idx" ON "TalentConsent"("endedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "TalentInvite_profileId_createdAt_idx" ON "TalentInvite"("profileId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TalentInvite_jobId_profileId_key" ON "TalentInvite"("jobId", "profileId");

-- AddForeignKey
ALTER TABLE "TalentConsent" ADD CONSTRAINT "TalentConsent_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalentConsent" ADD CONSTRAINT "TalentConsent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalentInvite" ADD CONSTRAINT "TalentInvite_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalentInvite" ADD CONSTRAINT "TalentInvite_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalentInvite" ADD CONSTRAINT "TalentInvite_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- موافقة قائمة واحدة لكل متقدم في كل شركة، وواحدة للمجموعة
CREATE UNIQUE INDEX "TalentConsent_open_key" ON "TalentConsent" ("profileId", COALESCE("companyId", '')) WHERE "endedAt" IS NULL;
