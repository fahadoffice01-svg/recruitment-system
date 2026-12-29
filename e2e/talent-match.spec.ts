import { expect, test } from "@playwright/test";
import { ADMIN, MAILPIT, approveJob, createDraftJob, createUser, login, newPage, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

test("publishing a job tells the recruiter who in the talent pool fits, and invites nobody", async ({ browser }) => {
  test.setTimeout(200_000);
  const id = stamp();
  const mail = (name: string) => `${name}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `أخصائي ${id}`, mail("rec"), "recruiter-pass-1", "RECRUITER");
  await sql(`update "Company" set "talentPoolMonths"=12 where id='company_default'`, []);
  const dep = `dep-${id}`;
  await sql(`insert into "Department" (id,"nameAr","nameEn","companyId") values ($1,$2,$2,'company_default')`, [dep, `قسم ${id}`]);

  // وظيفة سابقة مغلقة في القسم نفسه، ومسماها مختلف
  const past = `past-${id}`;
  await sql(
    `insert into "Job" (id,slug,"titleAr","titleEn","descriptionAr","descriptionEn",location,status,"companyId","departmentId","updatedAt") values ($1,$1,$2,$2,'-','-','جدة','CLOSED','company_default',$3,now())`,
    [past, `وظيفة سابقة ${id}`, dep],
  );
  const person = async (key: string, o: { years?: number; cv?: string; applied?: string; pooled?: boolean }) => {
    const p = `${key}-${id}`;
    await sql(`insert into "User" (id,email,name,role,"updatedAt") values ($1,$2,$3,'CANDIDATE',now())`, [p, mail(key), `${key} ${id}`]);
    await sql(`insert into "CandidateProfile" (id,"userId","yearsOfExperience","updatedAt") values ($1,$1,$2,now())`, [p, o.years ?? null]);
    await sql(`insert into "Resume" (id,"profileId","fileName","storageKey","mimeType","sizeBytes","extractedText") values ($1,$1,'cv.pdf',$1,'application/pdf',1,$2)`, [p, o.cv ?? "بلا صلة"]);
    if (o.applied) await sql(`insert into "Application" (id,"jobId","profileId",status,"updatedAt") values ($1,$2,$1,$3::"ApplicationStatus",now())`, [p, past, o.applied]);
    if (o.pooled !== false) {
      await sql(`insert into "TalentConsent" (id,"profileId","companyId","companyIds",text,source,"expiresAt") values ($1,$1,'company_default',array['company_default'],'-','ACCOUNT',now() + interval '100 days')`, [p]);
    }
    return p;
  };
  const cv = `Worked as a devops engineer ${id} for years`;
  const rejected = await person("rejected", { years: 5, applied: "REJECTED" });
  const unknown = await person("unknown", { cv });
  const invited = await person("invited", { years: 4, cv });
  await sql(`insert into "TalentInvite" (id,"profileId","jobId","createdAt") values ($1,$1,$2,now() - interval '5 days')`, [invited, past]);
  const out = [
    await person("junior", { years: 1, cv }),
    await person("unrelated", { years: 9 }),
    await person("hired", { years: 9, applied: "HIRED" }),
    await person("outsider", { years: 9, cv, pooled: false }),
  ];

  // طلب بالمسمى نفسه في شركة أخرى لا يُذكر سببًا هنا
  const other = `other-${id}`;
  await sql(`insert into "Company" (id,"nameAr","nameEn","updatedAt") values ($1,$2,$2,now())`, [other, `شركة ${id}`]);
  await sql(
    `insert into "Job" (id,slug,"titleAr","titleEn","descriptionAr","descriptionEn",location,status,"companyId","updatedAt") values ($1,$1,$2,$3,'-','-','جدة','CLOSED',$1,now())`,
    [other, `مهندس DevOps ${id}`, `DevOps Engineer ${id}`],
  );
  const elsewhere = await person("elsewhere", { years: 9 });
  await sql(`insert into "Application" (id,"jobId","profileId",status,"updatedAt") values ($1,$2,$1,'WITHDRAWN',now())`, [elsewhere, other]);
  out.push(elsewhere);

  const jobId = await createDraftJob(admin, id);
  await sql(`update "Job" set "minExperience"=3, "departmentId"=$2, "recruiterId"=(select id from "User" where email=$3) where id=$1`, [jobId, dep, mail("rec")]);
  await admin.goto(`/ar/dashboard/jobs/${jobId}`);
  await approveJob(admin);
  await runAutomationNow(admin);

  // رسالة واحدة بالعدد دون أسماء. من دُعي قريبًا لا يُحسب
  const message = await waitForMail(admin, mail("rec"), new RegExp(`من بنك المواهب لوظيفة.*${id}`));
  const { Text } = (await (await admin.request.get(`${MAILPIT}/api/v1/message/${message.ID}`)).json()) as { Text: string };
  expect(Text).toContain("وتمكن دعوته الآن: 2.");
  expect(Text).not.toContain("rejected");
  expect(Text).toContain(`/ar/dashboard/talent-pool?job=${jobId}&fit=1`);
  expect(await sql(`select status from "AutomationRun" where "jobId"=$1 and "ruleKey"='talent_match'`, [jobId])).toEqual([{ status: "DONE" }]);
  await runAutomationNow(admin);
  await admin.waitForTimeout(3000);
  const { messages } = (await (await admin.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${mail("rec")}`)}`)).json()) as { messages: { Subject: string }[] };
  expect(messages.filter((m) => m.Subject.startsWith("من بنك المواهب لوظيفة"))).toHaveLength(1);
  expect(await sql(`select id from "TalentInvite" where "jobId"=$1`, [jobId])).toHaveLength(0);

  // القائمة نفسها مع سبب كل شخص
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "recruiter-pass-1");
  await rec.goto(`/ar/dashboard/talent-pool?job=${jobId}&fit=1`);
  const row = (p: string) => rec.locator(`[data-talent="${p}"]`).filter({ visible: true });
  await expect(row(rejected).locator("[data-fit]")).toContainText("طلب سابق لوظيفة مشابهة في الشركة");
  await expect(row(rejected)).not.toContainText("رفض");
  await expect(row(unknown).locator("[data-fit]")).toContainText("المسمى مذكور في السيرة");
  await expect(row(unknown).locator("[data-fit]")).toContainText("الخبرة غير مذكورة");
  await expect(row(invited)).toContainText("تمكن دعوته بعد");
  await expect(row(rejected).getByRole("button", { name: "دعوة إلى التقديم" })).toBeVisible();
  for (const p of out) await expect(row(p)).toHaveCount(0);

  // إلغاء العلامة يعيد البحث في الجميع
  await rec.locator("input[name=fit]").filter({ visible: true }).uncheck();
  await rec.fill("input[name=q]", id);
  await rec.getByRole("button", { name: "بحث" }).filter({ visible: true }).click();
  await rec.waitForURL(/q=/);
  await expect(row(out[0])).toBeVisible();
  await expect(row(out[3])).toHaveCount(0);
  await expect(row(out[0]).locator("[data-fit]")).toHaveCount(0);

  // رابط الرسالة بعد إغلاق الوظيفة لا يعرض الجميع
  await sql(`update "Job" set status='CLOSED' where id=$1`, [jobId]);
  await rec.goto(`/ar/dashboard/talent-pool?job=${jobId}&fit=1`);
  await expect(rec.getByText("هذه الوظيفة لا تقبل التقديم الآن").filter({ visible: true })).toBeVisible();
  await expect(rec.locator("[data-talent]").filter({ visible: true })).toHaveCount(0);
  await sql(`update "Company" set "archivedAt"=now() where id=$1`, [other]);
});
