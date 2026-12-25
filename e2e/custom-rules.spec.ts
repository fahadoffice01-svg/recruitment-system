import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createPublishedJob, createUser, login, newPage, registerAndApply, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

const NEW_RULE = "/ar/dashboard/settings/automation/custom/new";

/** القواعد تشمل الشركة كلها، فالمصدر الفريد يحصرها في مرشحي هذا الاختبار */
async function createRule(page: Page, name: string, source: string, set: (form: ReturnType<Page["locator"]>) => Promise<void>) {
  await page.goto(NEW_RULE);
  const form = page.locator("form[data-custom-form]").filter({ visible: true });
  await form.locator("input[name=nameAr]").fill(name);
  await form.locator("input[name=nameEn]").fill(`${name} en`);
  await form.locator("input[name=source]").fill(source);
  await set(form);
  await form.locator('button:has-text("حفظ القاعدة")').click();
  await page.waitForURL(/automation\/custom\/(?!new)[a-z0-9]+$/);
  await expect(page.locator("[data-rule-state=stopped]").filter({ visible: true })).toBeVisible();
  return page.url();
}

const trial = (page: Page, count: number) => expect(page.locator(`[data-trial-count="${count}"]`).filter({ visible: true })).toBeVisible();
const state = (page: Page, value: string) => expect(page.locator(`[data-rule-state=${value}]`).filter({ visible: true })).toBeVisible();

test("a company builds its own rule, tries it, and staff confirm what it suggests", async ({ browser }) => {
  test.setTimeout(280_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const source = `s${id}`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "recruiter-pass-1", "RECRUITER");
  await createUser(admin, `Manager ${id}`, mail("mgr"), "manager-pass-1", "HR_MANAGER");
  const { slug } = await createPublishedJob(admin, id);
  const applicant = (who: string, from?: string) =>
    registerAndApply(browser, { slug, name: `${who} ${id}`, email: mail(who), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4", source: from });
  await applicant("first", source);
  await applicant("other");

  // لا رفض ولا عرض ولا تعيين في القائمة، ونقل المرحلة لا يتبع حدث دخول مرحلة
  await admin.goto(NEW_RULE);
  const actions = admin.locator("select[name=action] option").filter({ visible: false });
  await expect(admin.locator("select[name=action]")).toBeVisible();
  expect(await actions.evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value))).toEqual(["NOTIFY_TEAM", "ADD_TAG", "REQUEST_REVIEW", "MOVE_NEXT"]);
  await admin.locator("select[name=event]").selectOption("STAGE_ENTERED");
  await expect(admin.locator("select[name=action] option[value=MOVE_NEXT]")).toHaveCount(0);

  const url = await createRule(admin, `وسم ${id}`, source, async (form) => {
    await form.locator("select[name=action]").selectOption("ADD_TAG");
    await form.locator("input[name=tag]").fill(`vip-${id}`);
  });
  // التجربة تعرض صاحب المصدر وحده ولا تنفذ شيئًا
  await trial(admin, 1);
  await expect(admin.getByText(`first ${id}`).filter({ visible: true })).toBeVisible();

  // التفعيل لما يستجد يترك الحاليين
  await admin.click('button:has-text("تفعيل لما يستجد")');
  await state(admin, "active");
  await runAutomationNow(admin);
  const runs = () => sql(`select r.status from "AutomationRun" r join "CustomRule" c on c.id = r."customRuleId" where c.id = $1 order by r."createdAt"`, [url.split("/").pop()]);
  expect(await runs()).toHaveLength(0);

  await admin.goto(url);
  await admin.click('button:has-text("إيقاف القاعدة")');
  await state(admin, "stopped");
  await admin.click('button:has-text("تفعيل وتشمل الحاليين")');
  await state(admin, "active");
  await runAutomationNow(admin);
  expect(await runs()).toEqual([{ status: "SUGGESTED" }]);

  // الأخصائي يرى الاقتراح في صفحة الاقتراحات وفي صفحة المرشح، ولا يصل إلى القواعد
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "recruiter-pass-1");
  await rec.goto(url);
  await expect(rec).toHaveURL(/\/ar\/dashboard$/);
  await rec.goto("/ar/dashboard/suggestions");
  const link = rec.getByRole("link", { name: `first ${id}` }).filter({ visible: true });
  await expect(link).toBeVisible();
  const appUrl = (await link.getAttribute("href"))!;
  await rec.goto(appUrl);
  await expect(rec.locator("[data-suggestion]")).toContainText(`vip-${id}`);
  await rec.click('button:has-text("تنفيذ المحدد")');
  await expect(rec.locator("[data-suggestion]")).toHaveCount(0);
  await expect(rec.getByRole("button", { name: `إزالة الوسم vip-${id}` })).toBeVisible();

  // إزالة الوسم يدويًا لا تعيد الاقتراح
  await rec.getByRole("button", { name: `إزالة الوسم vip-${id}` }).click();
  await expect(rec.getByRole("button", { name: `إزالة الوسم vip-${id}` })).toHaveCount(0);
  await runAutomationNow(admin);
  expect(await runs()).toEqual([{ status: "DONE" }]);

  // التعديل يوقف القاعدة. ثم نقل تلقائي لطلب جديد من المصدر نفسه فقط
  await admin.goto(url);
  const form = admin.locator("form[data-custom-form]").filter({ visible: true });
  await form.locator("select[name=action]").selectOption("MOVE_NEXT");
  await form.locator("select[name=mode]").selectOption("AUTO");
  await form.locator('button:has-text("حفظ القاعدة")').click();
  await expect(form.locator("[role=status]")).toBeVisible();
  await state(admin, "stopped");
  await admin.click('button:has-text("تفعيل لما يستجد")');
  await state(admin, "active");
  await applicant("second", source);
  await runAutomationNow(admin);
  const orders = () =>
    sql(`select u.email, s."order" from "Application" a join "PipelineStage" s on s.id = a."stageId" join "CandidateProfile" p on p.id = a."profileId" join "User" u on u.id = p."userId" where u.email = any($1) order by s."order", u.email`, [[mail("first"), mail("second"), mail("other")]]);
  const expected = [
    { email: mail("first"), order: 0 },
    { email: mail("other"), order: 0 },
    { email: mail("second"), order: 1 },
  ];
  expect(await orders()).toEqual(expected);
  // دورة أخرى لا تنقله مرحلة ثانية
  await runAutomationNow(admin);
  expect(await orders()).toEqual(expected);

  // تنبيه الفريق عند دخول مرحلة
  await createRule(admin, `تنبيه ${id}`, source, async (f) => {
    await f.locator("select[name=event]").selectOption("STAGE_ENTERED");
    await f.locator("select[name=stageKind]").selectOption("");
    await f.locator("select[name=mode]").selectOption("AUTO");
  });
  await trial(admin, 1);
  await admin.click('button:has-text("تفعيل وتشمل الحاليين")');
  await state(admin, "active");
  const alertUrl = admin.url();
  await runAutomationNow(admin);
  await waitForMail(admin, mail("mgr"), new RegExp(`تنبيه ${id}`));

  // الحذف يبقي الاسم في السجل
  for (const u of [alertUrl, url]) {
    await admin.goto(u);
    await admin.click('button:has-text("حذف القاعدة")');
    await admin.waitForURL(/settings\/automation$/);
  }
  await expect(admin.locator("[data-custom-rule]").filter({ hasText: id })).toHaveCount(0);
  await expect(admin.locator("[data-run=custom]").filter({ hasText: `تنبيه ${id}` }).first()).toBeVisible();
});
