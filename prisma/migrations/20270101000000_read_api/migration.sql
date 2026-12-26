-- CreateTable
CREATE TABLE "ApiKey" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "scopes" TEXT[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "warnedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "companyId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiAccess" (
    "id" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "recordId" TEXT,
    "status" INTEGER NOT NULL,
    "records" INTEGER NOT NULL,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeletedApplication" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeletedApplication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_hash_key" ON "ApiKey"("hash");

-- CreateIndex
CREATE INDEX "ApiAccess_keyId_createdAt_idx" ON "ApiAccess"("keyId", "createdAt");

-- CreateIndex
CREATE INDEX "ApiAccess_createdAt_idx" ON "ApiAccess"("createdAt");

-- CreateIndex
CREATE INDEX "DeletedApplication_deletedAt_id_idx" ON "DeletedApplication"("deletedAt", "id");

-- CreateIndex
CREATE INDEX "Job_updatedAt_id_idx" ON "Job"("updatedAt", "id");

-- CreateIndex
CREATE INDEX "Application_updatedAt_id_idx" ON "Application"("updatedAt", "id");

-- AddForeignKey
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiAccess" ADD CONSTRAINT "ApiAccess_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "ApiKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- كل حذف لطلب، مباشرًا أو تبعًا لحذف الحساب أو مدة الاحتفاظ، يترك معرّفه فقط ليحذفه النظام المتصل
CREATE FUNCTION "record_deleted_application"() RETURNS trigger AS $$
BEGIN
  INSERT INTO "DeletedApplication" ("id", "companyId", "deletedAt")
  SELECT OLD."id", "companyId", clock_timestamp() AT TIME ZONE 'UTC' FROM "Job" WHERE "id" = OLD."jobId"
  ON CONFLICT ("id") DO NOTHING;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Application_deleted" AFTER DELETE ON "Application" FOR EACH ROW EXECUTE FUNCTION "record_deleted_application"();
