-- بحث لا يفرّق بين صور كتابة الكلمة نفسها، وبفهرس يبقى سريعًا مع عشرات الآلاف من السير
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- الشكل الذي يُقارن به البحث:
-- NFKC يعيد حروف العربية المستخرجة من PDF بأشكالها المتصلة (ﻣﺤﻤﺪ) إلى حروفها،
-- ثم يُحذف التشكيل والتطويل وعلامات الاتجاه، وتوحّد الهمزات والتاء المربوطة والألف المقصورة والأرقام وحالة الأحرف
CREATE FUNCTION search_key(value TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$ SELECT translate(lower(regexp_replace(normalize(value, NFKC), '[\u0610-\u061A\u0640\u064B-\u065F\u0670\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]', '', 'g')), 'أإآٱةىیک٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', 'ااااهييك01234567890123456789') $$;

-- نص السيرة ورسالة التقديم طويلان، فيُحفظ شكلهما الموحّد بدل حسابه مع كل بحث. تحدّثه قاعدة البيانات وحدها
ALTER TABLE "Resume" ADD COLUMN "searchKey" TEXT GENERATED ALWAYS AS (search_key("extractedText")) STORED;
ALTER TABLE "Application" ADD COLUMN "searchKey" TEXT GENERATED ALWAYS AS (search_key("coverLetter")) STORED;

-- فهرس على دالة لا يعبّر عنه ملف Prisma
CREATE INDEX "User_search_idx" ON "User" USING gin (search_key("name") gin_trgm_ops, search_key("email") gin_trgm_ops);
CREATE INDEX "Resume_search_idx" ON "Resume" USING gin ("searchKey" gin_trgm_ops);
CREATE INDEX "Application_search_idx" ON "Application" USING gin ("searchKey" gin_trgm_ops);
CREATE INDEX "Application_profileId_idx" ON "Application" ("profileId");
CREATE INDEX "Application_resumeId_idx" ON "Application" ("resumeId");
