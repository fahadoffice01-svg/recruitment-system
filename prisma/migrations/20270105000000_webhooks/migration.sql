-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('PENDING', 'DELIVERED', 'FAILED');

-- CreateTable
CREATE TABLE "WebhookEndpoint" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "events" TEXT[],
    "secret" TEXT NOT NULL,
    "oldSecret" TEXT,
    "oldSecretUntil" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "failedAt" TIMESTAMP(3),
    "notifiedAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "companyId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "WebhookEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,
    "httpStatus" INTEGER,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "attemptedAt" TIMESTAMP(3),

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WebhookDelivery_endpointId_status_nextAttemptAt_idx" ON "WebhookDelivery"("endpointId", "status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_endpointId_createdAt_idx" ON "WebhookDelivery"("endpointId", "createdAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_createdAt_idx" ON "WebhookDelivery"("createdAt");

-- AddForeignKey
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "WebhookEndpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- إشعار لكل عنوان يعمل ويشترك في هذا الحدث لهذه الشركة. يُحفظ مع التغيير أو يُلغى معه
CREATE FUNCTION "queue_webhooks"("event" TEXT, "record" TEXT, "company" TEXT) RETURNS void AS $$
  INSERT INTO "WebhookDelivery" ("id", "endpointId", "type", "recordId", "nextAttemptAt", "createdAt")
  SELECT 'msg_' || replace(gen_random_uuid()::text, '-', ''), e."id", "event", "record", clock_timestamp() AT TIME ZONE 'UTC', clock_timestamp() AT TIME ZONE 'UTC'
  FROM "WebhookEndpoint" e
  WHERE e."active" AND "event" = ANY(e."events") AND (e."companyId" IS NULL OR e."companyId" = "company")
  -- عنوان يُحذف في اللحظة نفسها يُتخطى، ولا يُفشل عملية المستخدم
  FOR KEY SHARE OF e;
$$ LANGUAGE sql;

CREATE FUNCTION "notify_job_change"() RETURNS trigger AS $$
BEGIN
  PERFORM "queue_webhooks"(CASE NEW."status" WHEN 'PUBLISHED' THEN 'job.published' ELSE 'job.closed' END, NEW."id", NEW."companyId");
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Job_webhooks_insert" AFTER INSERT ON "Job" FOR EACH ROW
  WHEN (NEW."status" = 'PUBLISHED') EXECUTE FUNCTION "notify_job_change"();
CREATE TRIGGER "Job_webhooks_update" AFTER UPDATE OF "status" ON "Job" FOR EACH ROW
  -- إلغاء وظيفة لم تُنشر قط لا يعني من لم يسمع بها
  WHEN (OLD."status" IS DISTINCT FROM NEW."status" AND (NEW."status" = 'PUBLISHED' OR (NEW."status" = 'CLOSED' AND NEW."publishedAt" IS NOT NULL))) EXECUTE FUNCTION "notify_job_change"();

CREATE FUNCTION "notify_application_change"() RETURNS trigger AS $$
DECLARE
  "app" "Application" := COALESCE(NEW, OLD);
  "company" TEXT;
BEGIN
  SELECT "companyId" INTO "company" FROM "Job" WHERE "id" = "app"."jobId";
  -- الوظيفة نفسها حُذفت
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM "queue_webhooks"('application.created', "app"."id", "company");
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM "queue_webhooks"('application.deleted', "app"."id", "company");
  ELSE
    PERFORM "queue_webhooks"('application.updated', "app"."id", "company");
    IF NEW."status" = 'HIRED' AND OLD."status" <> 'HIRED' THEN
      PERFORM "queue_webhooks"('application.hired', "app"."id", "company");
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Application_webhooks" AFTER INSERT OR DELETE ON "Application" FOR EACH ROW EXECUTE FUNCTION "notify_application_change"();
CREATE TRIGGER "Application_webhooks_update" AFTER UPDATE OF "status", "stageId" ON "Application" FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status" OR OLD."stageId" IS DISTINCT FROM NEW."stageId") EXECUTE FUNCTION "notify_application_change"();
