-- DropIndex
DROP INDEX "Application_jobId_status_idx";

-- AlterTable
ALTER TABLE "ScreeningQuestion" ADD COLUMN     "weight" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "score" INTEGER;

-- CreateIndex
CREATE INDEX "Application_jobId_status_score_idx" ON "Application"("jobId", "status", "score");


-- تنبيه المتقدم المكرر: آخر تسعة أرقام تساوي بين 05 و966 و00966
CREATE FUNCTION phone_key(value TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT right(regexp_replace(coalesce(value, ''), '[^0-9]', '', 'g'), 9) $$;

-- توحيد الاسم والمدينة: المسافات وحالة الأحرف والهمزات والتاء المربوطة والألف المقصورة
CREATE FUNCTION text_key(value TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT translate(lower(btrim(regexp_replace(coalesce(value, ''), '[[:space:]]+', ' ', 'g'))), 'أإآةى', 'اااهي') $$;

-- فهارس على دوال لا يعبّر عنها ملف Prisma
CREATE INDEX "CandidateProfile_phone_key_idx" ON "CandidateProfile" (phone_key("phone"));
CREATE INDEX "User_name_key_idx" ON "User" (text_key("name"));
