import { expect, test, type Page } from "@playwright/test";
import { ADMIN, approveJob, closeJob, createDraftJob, createPublishedJob, createUser, login, newPage, registerAndApply, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

const status = async (jobId: string) => (await sql(`select status from "Job" where id = $1`, [jobId]))[0].status;

async function deleteAccount(page: Page, email: string) {
  await page.goto("/ar/account/profile");
  await page.fill("input[name=confirm]", email);
  await page.locator("form", { has: page.locator("input[name=confirm]") }).locator("button[type=submit]").click();
  await expect.poll(async () => (await sql(`select count(*)::int n from "User" where email = $1`, [email]))[0].n).toBe(0);
}

test("a cancelled job gets a written reason, regrets for its candidates and a report without names", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `lead ${id}`, mail("lead"), "staff-pass-1", "INTERVIEWER");
  await createUser(admin, `other ${id}`, mail("other"), "staff-pass-1", "INTERVIEWER");
  await createUser(admin, `rec ${id}`, mail("rec"), "staff-pass-1", "RECRUITER");

  const { jobId, slug } = await createPublishedJob(admin, id);
  await sql(`update "Job" set "hiringManagerId" = (select id from "User" where email = $2) where id = $1`, [jobId, mail("lead")]);
  const jobUrl = `/ar/dashboard/jobs/${jobId}`;
  const applicant = (who: string, resident: "yes" | "no") => ({ slug, name: `${who} ${id}`, email: mail(who), resume: "tests/fixtures/sample-cv.pdf", resident, years: "4", source: "linkedin" });
  const first = await registerAndApply(browser, applicant("first", "yes"));
  await registerAndApply(browser, applicant("second", "no"));
  // متقدم يحذف حسابه وهو قيد النظر يُحسب منسحبًا
  const gone = await registerAndApply(browser, applicant("gone", "yes"));
  await deleteAccount(gone, mail("gone"));

  // من لا يعتمد الوظائف لا يغلقها، ولا تقرير قبل الإغلاق
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "staff-pass-1");
  await rec.goto(jobUrl);
  await expect(rec.getByRole("heading", { level: 1 })).toContainText(id);
  await expect(rec.locator("[data-close-job]")).toHaveCount(0);
  await rec.goto(`${jobUrl}/report`);
  await expect(rec.getByText("تقرير إغلاق الوظيفة")).toHaveCount(0);

  await admin.goto(jobUrl);
  await closeJob(admin, "CANCELLED", "تغيّرت ميزانية القسم");
  expect(await status(jobId)).toBe("CLOSED");
  await expect(admin.getByText("تغيّرت ميزانية القسم").filter({ visible: true })).toBeVisible();
  await expect(admin.getByText(/أُلغيت الوظيفة\. عدد المرشحين الذين ينتظرون ردًا: 1/)).toBeVisible();

  // التقرير أولي ما دام مرشح قيد النظر، ولا يُرسل بعد
  await admin.goto(`${jobUrl}/report`);
  await expect(admin.locator("[data-unfinished]")).toContainText("1");
  await runAutomationNow(admin);
  expect((await sql(`select "reportedAt" r from "JobClosing" where "jobId" = $1`, [jobId]))[0].r).toBeNull();

  await admin.goto(jobUrl);
  await admin.click('button:has-text("إرسال الاعتذار لبقية المرشحين")');
  await expect(admin.getByText(/المرشحين الذين ينتظرون ردًا/)).toHaveCount(0);
  await runAutomationNow(admin);
  await waitForMail(admin, mail("lead"), /تقرير إغلاق الوظيفة/);

  // المدير المباشر يفتحه وحده بين المقيّمين، دون أسماء ولا رواتب
  const lead = await newPage(browser);
  await login(lead, mail("lead"), "staff-pass-1");
  await lead.goto(`${jobUrl}/report`);
  const main = lead.locator("main").filter({ visible: true }).last();
  await expect(main.getByText("تغيّرت ميزانية القسم")).toBeVisible();
  await expect(main.locator("[data-unfinished]")).toHaveCount(0);
  await expect(main.locator('[data-row="linkedin"]')).toContainText("3");
  await expect(main.getByText("انسحبوا بأنفسهم: 1")).toBeVisible();
  await expect(main.locator('[data-row="positionCancelled"]')).toContainText("أُلغيت الوظيفة");
  await expect(main.locator('[data-row="knockout"]')).toContainText("1");
  await expect(main).not.toContainText(`first ${id}`);
  await expect(main).not.toContainText("راتب");
  const other = await newPage(browser);
  await login(other, mail("other"), "staff-pass-1");
  await other.goto(`${jobUrl}/report`);
  await expect(other.getByText("تغيّرت ميزانية القسم")).toHaveCount(0);

  // حذف المتقدم حسابه لا ينقص أعداد التقرير
  await deleteAccount(first, mail("first"));
  await expect.poll(async () => (await sql(`select count(*)::int n from "Application" where "jobId" = $1`, [jobId]))[0].n).toBe(1);
  await lead.reload();
  await expect(main.locator('[data-row="linkedin"]')).toContainText("3");
  await expect(main.locator('[data-row="positionCancelled"]')).toContainText("1");
  await admin.goto("/ar/dashboard/reports");
  await expect(admin.locator(`a[href$="/jobs/${jobId}/report"]`)).toBeVisible();
});

test("a job cancelled before publishing comes back as a draft that needs approval", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const jobId = await createDraftJob(admin, id);
  await closeJob(admin, "CANCELLED", "دُمج الدور مع وظيفة أخرى");
  expect(await status(jobId)).toBe("CLOSED");
  await admin.click('button:has-text("إعادة إلى المسودة")');
  await expect.poll(() => status(jobId)).toBe("DRAFT");
  expect(await sql(`select 1 from "JobClosing" where "jobId" = $1`, [jobId])).toHaveLength(0);
  await admin.goto(`/ar/dashboard/jobs/${jobId}`);
  await approveJob(admin);
  expect(await status(jobId)).toBe("PUBLISHED");
});
