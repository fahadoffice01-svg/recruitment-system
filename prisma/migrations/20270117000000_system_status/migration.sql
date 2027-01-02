-- CreateTable
CREATE TABLE "EmailFailure" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "queuedAt" TIMESTAMP(3) NOT NULL,
    "failedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailFailure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemMark" (
    "key" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "detail" TEXT,

    CONSTRAINT "SystemMark_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "EmailFailure_failedAt_idx" ON "EmailFailure"("failedAt");

-- CreateIndex
CREATE INDEX "EmailFailure_userId_idx" ON "EmailFailure"("userId");

-- AddForeignKey
ALTER TABLE "EmailFailure" ADD CONSTRAINT "EmailFailure_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

