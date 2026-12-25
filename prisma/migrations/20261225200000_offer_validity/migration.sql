-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "rangeReason" TEXT;

-- AlterTable
ALTER TABLE "ApprovalPolicy" ADD COLUMN     "aboveRange" BOOLEAN NOT NULL DEFAULT false;

