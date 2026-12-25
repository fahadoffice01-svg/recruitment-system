-- CreateEnum
CREATE TYPE "InviteStatus" AS ENUM ('OPEN', 'BOOKED', 'EXPIRED', 'CANCELLED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "customAvailability" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AvailabilityWindow" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,

    CONSTRAINT "AvailabilityWindow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusyTime" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,

    CONSTRAINT "BusyTime_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterviewInvite" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "type" "InterviewType" NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "location" TEXT,
    "meetingUrl" TEXT,
    "until" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" "InviteStatus" NOT NULL DEFAULT 'OPEN',
    "reminderSentAt" TIMESTAMP(3),
    "createdById" TEXT,
    "interviewId" TEXT,
    "changedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InterviewInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InviteInterviewer" (
    "inviteId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "InviteInterviewer_pkey" PRIMARY KEY ("inviteId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "AvailabilityWindow_userId_weekday_key" ON "AvailabilityWindow"("userId", "weekday");

-- CreateIndex
CREATE INDEX "BusyTime_userId_endsAt_idx" ON "BusyTime"("userId", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "InterviewInvite_interviewId_key" ON "InterviewInvite"("interviewId");

-- CreateIndex
CREATE INDEX "InterviewInvite_applicationId_status_idx" ON "InterviewInvite"("applicationId", "status");

-- CreateIndex
CREATE INDEX "InterviewInvite_status_expiresAt_idx" ON "InterviewInvite"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "AvailabilityWindow" ADD CONSTRAINT "AvailabilityWindow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusyTime" ADD CONSTRAINT "BusyTime_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewInvite" ADD CONSTRAINT "InterviewInvite_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewInvite" ADD CONSTRAINT "InterviewInvite_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewInvite" ADD CONSTRAINT "InterviewInvite_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InviteInterviewer" ADD CONSTRAINT "InviteInterviewer_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "InterviewInvite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InviteInterviewer" ADD CONSTRAINT "InviteInterviewer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- أوقات الشركة الافتراضية: الأحد إلى الخميس، 9 صباحًا إلى 5 مساءً. تُعدّل من صفحة «أوقاتي»
INSERT INTO "AvailabilityWindow" ("id", "userId", "weekday", "startMinute", "endMinute")
SELECT 'company-' || d, NULL, d, 540, 1020 FROM generate_series(0, 4) AS d;

-- يوم واحد لكل صف من أوقات الشركة: الفهرس العام لا يشمل الصفوف بلا موظف
CREATE UNIQUE INDEX "AvailabilityWindow_company_weekday_key" ON "AvailabilityWindow" ("weekday") WHERE "userId" IS NULL;
