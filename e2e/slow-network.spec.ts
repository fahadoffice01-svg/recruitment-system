import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createPublishedJob, login, newPage, registerAndApply, sql, stamp } from "./helpers";

test("what is sent before the page finishes loading is saved, and never lands in the address", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const email = `slow-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { slug } = await createPublishedJob(admin, id);
  const other = await createPublishedJob(admin, `${id}2`);
  const candidate = await registerAndApply(browser, { slug, name: `Slow ${id}`, email, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  const [app] = await sql(`select a.id from "Application" a join "CandidateProfile" p on p.id=a."profileId" join "User" u on u.id=p."userId" where u.email=$1`, [email]);

  /** الصفحة ظاهرة ونصوصها البرمجية لم تصل بعد */
  const early = async (page: Page, url: string, act: () => Promise<void>) => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_next/static/**/*.js*", async (route) => {
      await gate;
      await route.continue().catch(() => {});
    });
    await page.goto(url, { waitUntil: "commit" });
    await act();
    release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  };

  const path = `/ar/dashboard/applications/${app.id}`;
  await early(admin, path, async () => {
    await admin.fill("textarea[name=body]", `ملاحظة ${id}`);
    await admin.locator("form", { has: admin.locator("textarea[name=body]") }).locator("button[type=submit]").click({ noWaitAfter: true });
  });
  await expect.poll(async () => (await sql(`select count(*)::int n from "Note" where "applicationId"=$1 and body=$2`, [app.id, `ملاحظة ${id}`]))[0].n).toBe(1);
  expect(new URL(admin.url()).search).toBe("");

  // حقل يتابعه المتصفح أثناء الكتابة: الراتب
  await early(admin, path, async () => {
    await admin.fill("input[name=salary]", "21000");
    await admin.click('button:has-text("حفظ مسودة العرض")', { noWaitAfter: true });
  });
  await expect.poll(async () => (await sql(`select salary::int from "Offer" where "applicationId"=$1`, [app.id]))[0]?.salary).toBe(21000);
  expect(new URL(admin.url()).search).toBe("");

  // كُتب قبل التحميل وأُرسل بعده
  await early(admin, path, () => admin.fill("input[name=salary]", "22000"));
  await admin.waitForLoadState("networkidle");
  await expect(admin.locator("input[name=salary]")).toHaveValue("22000");
  await admin.click('button:has-text("حفظ مسودة العرض")');
  await expect.poll(async () => (await sql(`select salary::int from "Offer" where "applicationId"=$1`, [app.id]))[0]?.salary).toBe(22000);

  // إجراء ملفوف في المتصفح: يُعاد تنفيذه بعد التحميل
  await early(admin, "/ar/dashboard/settings/messages", async () => {
    const form = admin.locator("form", { has: admin.locator("input[name=nameAr]") }).last();
    await form.locator("input[name=nameAr]").fill(`بطيء ${id}`);
    await form.locator("input[name=nameEn]").fill(`Slow ${id}`);
    await form.locator("textarea[name=bodyAr]").fill("مرحبًا، نص للتجربة");
    await form.locator("textarea[name=bodyEn]").fill("Hello, a test message");
    await form.locator("button[type=submit]").click({ noWaitAfter: true });
  });
  await expect.poll(async () => (await sql(`select count(*)::int n from "MessageTemplate" where "nameAr"=$1`, [`بطيء ${id}`]))[0].n).toBe(1);
  await sql(`delete from "MessageTemplate" where "nameAr"=$1`, [`بطيء ${id}`]);

  // أسئلة الوظيفة لا تصل قبل التحميل، فينتظر زر الحفظ حتى لا تُحفظ الوظيفة بلا تعديلاتها
  await early(admin, "/ar/dashboard/jobs/new", () => expect(admin.locator("form button[type=submit]:visible").last()).toBeDisabled());
  await expect(admin.locator("form button[type=submit]:visible").last()).toBeEnabled();

  // قائمة تتبعها حقول أخرى تنتظر أيضًا، فلا يظهر اختيار لم تعرفه الصفحة
  await early(admin, "/ar/dashboard/jobs/new", () => expect(admin.locator("select[name=stageTemplateId]:visible")).toBeDisabled());
  await expect(admin.locator("select[name=stageTemplateId]:visible")).toBeEnabled();

  // التقديم على وظيفة من جوال بطيء
  await early(candidate, `/ar/careers/${other.slug}/apply`, async () => {
    await candidate.check('input[name^="q_"][value=yes]');
    await candidate.fill('input[type=number][name^="q_"]', "4");
    await candidate.check("input[name=consent]");
    await candidate.click('button:has-text("إرسال الطلب")', { noWaitAfter: true });
  });
  await candidate.waitForURL(/account\?applied=/);
  expect((await sql(`select count(*)::int n from "Application" where "jobId"=$1`, [other.jobId]))[0].n).toBe(1);
});
