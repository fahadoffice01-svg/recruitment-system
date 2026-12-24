-- آخر موعد للتقديم كان محفوظًا بنهاية اليوم بتوقيت UTC، وصار بنهاية اليوم بتوقيت الشركة (الرياض عند الترقية)
UPDATE "Job" SET "closesAt" = "closesAt" - INTERVAL '3 hours' WHERE to_char("closesAt", 'HH24:MI:SS') = '23:59:59';

-- الوظائف المنتهية قبل الترقية تُغلق هنا بصمت، حتى لا ترسل الأتمتة بريدًا عن كل منها في أول تشغيل
UPDATE "Job" SET "status" = 'CLOSED', "updatedAt" = CURRENT_TIMESTAMP WHERE "status" = 'PUBLISHED' AND "closesAt" < CURRENT_TIMESTAMP;
