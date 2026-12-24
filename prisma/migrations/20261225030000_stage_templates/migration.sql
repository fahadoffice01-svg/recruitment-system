-- CreateTable
CREATE TABLE "StageTemplate" (
    "id" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StageTemplateStage" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "kind" "StageKind" NOT NULL,

    CONSTRAINT "StageTemplateStage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StageTemplateStage_templateId_order_key" ON "StageTemplateStage"("templateId", "order");

-- AddForeignKey
ALTER TABLE "StageTemplateStage" ADD CONSTRAINT "StageTemplateStage_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "StageTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- قوالب جاهزة. الأول هو المسار الذي كانت تأخذه كل وظيفة قبل القوالب
INSERT INTO "StageTemplate" ("id", "nameAr", "nameEn", "isDefault", "createdAt", "updatedAt") VALUES
  ('tpl_standard', 'المسار القياسي للوظائف التقنية', 'Standard technical', true, now(), now()),
  ('tpl_fast', 'المسار السريع', 'Fast track', false, now() + interval '1 second', now()),
  ('tpl_graduate', 'الخريجون والتدريب', 'Graduates and interns', false, now() + interval '2 seconds', now()),
  ('tpl_leadership', 'الوظائف القيادية', 'Leadership', false, now() + interval '3 seconds', now());

INSERT INTO "StageTemplateStage" ("id", "templateId", "order", "nameAr", "nameEn", "kind")
SELECT s."templateId" || '_' || s."order", s."templateId", s."order", s."nameAr", s."nameEn", s."kind"::"StageKind"
FROM (VALUES
  ('tpl_standard', 0, 'جديد', 'New', 'SCREENING'),
  ('tpl_standard', 1, 'فرز أولي', 'Screening', 'SCREENING'),
  ('tpl_standard', 2, 'مقابلة هاتفية', 'Phone interview', 'INTERVIEW'),
  ('tpl_standard', 3, 'مقابلة تقنية', 'Technical interview', 'INTERVIEW'),
  ('tpl_standard', 4, 'مقابلة نهائية', 'Final interview', 'INTERVIEW'),
  ('tpl_standard', 5, 'عرض وظيفي', 'Offer', 'OFFER'),
  ('tpl_standard', 6, 'تعيين', 'Hired', 'HIRED'),
  ('tpl_fast', 0, 'جديد', 'New', 'SCREENING'),
  ('tpl_fast', 1, 'فرز أولي', 'Screening', 'SCREENING'),
  ('tpl_fast', 2, 'مقابلة', 'Interview', 'INTERVIEW'),
  ('tpl_fast', 3, 'عرض وظيفي', 'Offer', 'OFFER'),
  ('tpl_fast', 4, 'تعيين', 'Hired', 'HIRED'),
  ('tpl_graduate', 0, 'جديد', 'New', 'SCREENING'),
  ('tpl_graduate', 1, 'فرز أولي', 'Screening', 'SCREENING'),
  ('tpl_graduate', 2, 'اختبار القدرات', 'Assessment', 'SCREENING'),
  ('tpl_graduate', 3, 'مقابلة', 'Interview', 'INTERVIEW'),
  ('tpl_graduate', 4, 'عرض وظيفي', 'Offer', 'OFFER'),
  ('tpl_graduate', 5, 'تعيين', 'Hired', 'HIRED'),
  ('tpl_leadership', 0, 'جديد', 'New', 'SCREENING'),
  ('tpl_leadership', 1, 'فرز أولي', 'Screening', 'SCREENING'),
  ('tpl_leadership', 2, 'مقابلة الموارد البشرية', 'HR interview', 'INTERVIEW'),
  ('tpl_leadership', 3, 'مقابلة الإدارة', 'Leadership interview', 'INTERVIEW'),
  ('tpl_leadership', 4, 'التحقق من المراجع', 'Reference check', 'SCREENING'),
  ('tpl_leadership', 5, 'عرض وظيفي', 'Offer', 'OFFER'),
  ('tpl_leadership', 6, 'تعيين', 'Hired', 'HIRED')
) AS s("templateId", "order", "nameAr", "nameEn", "kind");
