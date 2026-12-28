-- CreateEnum
CREATE TYPE "DataRequestType" AS ENUM ('ACCESS', 'CORRECTION', 'DELETION', 'OBJECTION', 'OTHER');

-- CreateEnum
CREATE TYPE "DataRequestChannel" AS ENUM ('ACCOUNT', 'EMAIL', 'PHONE', 'IN_PERSON');

-- CreateEnum
CREATE TYPE "DataRequestOutcome" AS ENUM ('DONE', 'PARTIAL', 'REFUSED', 'WITHDRAWN', 'ACCOUNT_DELETED');

-- CreateTable
CREATE TABLE "DataRequest" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "type" "DataRequestType" NOT NULL,
    "channel" "DataRequestChannel" NOT NULL,
    "profileId" TEXT,
    "requester" TEXT,
    "details" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "extendedAt" TIMESTAMP(3),
    "extensionReason" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "assigneeId" TEXT,
    "outcome" "DataRequestOutcome",
    "reply" TEXT,
    "closedAt" TIMESTAMP(3),
    "warnedAt" TIMESTAMP(3),
    "overdueSentAt" TIMESTAMP(3),
    "mailFailedAt" TIMESTAMP(3),
    "clearedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DataRequest_number_key" ON "DataRequest"("number");

-- CreateIndex
CREATE INDEX "DataRequest_outcome_dueAt_idx" ON "DataRequest"("outcome", "dueAt");

-- CreateIndex
CREATE INDEX "DataRequest_profileId_idx" ON "DataRequest"("profileId");

-- CreateIndex
CREATE INDEX "DataRequest_closedAt_idx" ON "DataRequest"("closedAt");

-- AddForeignKey
ALTER TABLE "DataRequest" ADD CONSTRAINT "DataRequest_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataRequest" ADD CONSTRAINT "DataRequest_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

