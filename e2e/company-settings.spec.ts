import { expect, test, type Page } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createPublishedJob, login, newPage, registerAndApply, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

const SETTINGS = "/ar/dashboard/settings";

test("a company overrides the group settings for its own jobs and can return to them", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);

  await admin.goto("/ar/dashboard/companies");
  const add = admin.locator("section", { has: admin.locator("h2", { hasText: "شركة جديدة" }) });
  await add.locator("input[name=nameAr]").fill(`شركة الإعدادات ${id}`);
  await add.locator("input[name=nameEn]").fill(`Settings Co ${id}`);
  await add.locator("button[type=submit]").click();
  await expect(admin.locator("details[data-company]", { hasText: `شركة الإعدادات ${id}` })).toBeVisible();
  const branchId = (await admin.locator("details[data-company]", { hasText: `شركة الإعدادات ${id}` }).getAttribute("data-company"))!;
  const hire = async (who: string, role: string, company: string) => {
    await admin.goto("/ar/dashboard/users");
    await admin.fill("input[name=name]", `${who} ${id}`);
    await admin.fill("input[name=email]", mail(who));
    await admin.fill("input[name=password]", "staff-pass-1");
    await admin.locator("select[name=role]").first().selectOption(role);
    await admin.locator("select[name=companyId]").first().selectOption(company);
    await admin.click('button:has-text("إضافة")');
    await expect(admin.getByText(mail(who)).first()).toBeVisible();
  };
  await hire("smgr", "HR_MANAGER", branchId);
  await hire("sfin", "INTERVIEWER", branchId);
  await hire("sout", "INTERVIEWER", "company_default");
  const mgr = await newPage(browser);
  mgr.on("dialog", (d) => d.accept());
  await login(mgr, mail("smgr"), "staff-pass-1");

  // المراحل: قوالب المجموعة للقراءة، وقالب للشركة يصير افتراضيها وحدها
  await mgr.goto(`${SETTINGS}/stages`);
  const shared = mgr.locator("details[data-template]").first();
  await shared.locator("> summary").click();
  await expect(shared.getByText("هذا المسار للمجموعة كلها")).toBeVisible();
  await expect(shared.locator("input[name=nameAr]")).toHaveCount(0);
  const fresh = mgr.locator("section", { has: mgr.locator("h2", { hasText: "مسار جديد" }) });
  await fresh.locator("input[name=nameAr]").first().fill(`مسار الشركة ${id}`);
  await fresh.locator("input[name=nameEn]").first().fill(`Company pipeline ${id}`);
  await fresh.locator("button[type=submit]").click();
  const own = mgr.locator("details[data-template]", { hasText: `مسار الشركة ${id}` });
  await expect(own.locator('[data-scope="own"]')).toBeVisible();
  await own.locator("> summary").click();
  await own.locator('button:has-text("افتراضي")').click();
  await expect(own.locator("> summary").getByText("افتراضي")).toBeVisible();
  const [template] = await sql(`select id from "StageTemplate" where "nameEn" = $1`, [`Company pipeline ${id}`]);
  await mgr.goto("/ar/dashboard/jobs/new");
  await expect(mgr.locator("select[name=stageTemplateId]")).toHaveValue(template.id);
  await admin.goto("/ar/dashboard/jobs/new");
  await expect(admin.locator(`select[name=stageTemplateId] option[value="${template.id}"]`)).toHaveCount(0);
  await admin.locator("select[name=companyId]").selectOption(branchId);
  await expect(admin.locator("select[name=stageTemplateId]")).toHaveValue(template.id);

  // البريد: نص الشركة لمتقدمي وظائفها فقط
  await mgr.goto(`${SETTINGS}/emails`);
  const received = mgr.locator('details[data-event="application.received"]');
  await expect(received.locator('[data-scope="inherited"]')).toBeVisible();
  await received.locator("summary").click();
  await received.locator("input[name=subjectAr]").fill(`أهلًا من الشركة ${id}: {{job}}`);
  await received.locator('form:has(textarea) button[type=submit]').click();
  await expect(received.locator('[data-scope="own"]')).toBeVisible();
  await expect(received.locator("[role=status]")).toBeVisible();
  const branchDraft = await createDraftJob(mgr, `SB${id}`);
  const branchSlug = await approveJob(mgr);
  const main = await createPublishedJob(admin, `SM${id}`);
  const cv = { resume: "tests/fixtures/sample-cv.pdf", resident: "yes" as const, years: "4" };
  await registerAndApply(browser, { slug: branchSlug, name: `Huda ${id}`, email: mail("huda"), ...cv });
  await registerAndApply(browser, { slug: main.slug, name: `Badr ${id}`, email: mail("badr"), ...cv });
  await waitForMail(admin, mail("huda"), new RegExp(`أهلًا من الشركة ${id}`));
  expect((await waitForMail(admin, mail("badr"), new RegExp(`SM${id}`))).Subject).not.toContain("أهلًا من الشركة");

  // الأتمتة: الشركة تقترح الإغلاق، والمجموعة تغلق تلقائيًا
  await mgr.goto(`${SETTINGS}/automation`);
  await expect(mgr.locator('button:has-text("فحص الآن")')).toHaveCount(0);
  const rule = mgr.locator("section", { has: mgr.locator('form[data-rule="job_expired"]') });
  await rule.locator("select[name=mode]").selectOption("SUGGEST");
  await rule.locator('form[data-rule] button[type=submit]').click();
  await expect(rule.locator('[data-scope="own"]')).toBeVisible();
  await sql(`update "Job" set "closesAt" = now() - interval '1 hour' where id = any($1)`, [[branchDraft, main.jobId]]);
  await runAutomationNow(admin);
  const statusOf = async (job: string) => (await sql(`select status from "Job" where id = $1`, [job]))[0].status;
  await expect.poll(() => statusOf(main.jobId)).toBe("CLOSED");
  expect(await statusOf(branchDraft)).toBe("PUBLISHED");
  expect(await sql(`select status from "AutomationRun" where "jobId" = $1 and "ruleKey" = 'job_expired'`, [branchDraft])).toEqual([{ status: "SUGGESTED" }]);
  // الرجوع إلى إعداد المجموعة يغلقها في الفحص التالي
  await rule.locator('button:has-text("الرجوع إلى إعداد المجموعة")').click();
  await expect(rule.locator('[data-scope="inherited"]')).toBeVisible();
  await expect(rule.locator("select[name=mode]")).toHaveValue("AUTO");
  await runAutomationNow(admin);
  await expect.poll(() => statusOf(branchDraft)).toBe("CLOSED");

  // نموذج عُدّل يدويًا لا يغيّر إعدادات شركة أخرى
  await rule.locator("select[name=mode]").selectOption("OFF");
  await rule.locator("form[data-rule] input[name=companyId]").evaluate((el) => ((el as HTMLInputElement).value = "company_default"));
  await rule.locator('form[data-rule] button[type=submit]').click();
  await mgr.waitForURL(/\/ar\/dashboard$/);
  expect(await sql(`select key from "CompanyAutomationRule" where "companyId" = 'company_default' and key = 'job_expired'`, [])).toHaveLength(0);

  // أوقات العمل: السبت والأحد للشركة، والأحد من أيام المجموعة أيضًا، ومن لم يحدد أوقاته فيها يتبعها
  await mgr.goto("/ar/dashboard/availability");
  const hours = mgr.locator('form[data-hours="company"]');
  await hours.locator("input[name=useCompany]").uncheck();
  for (let d = 1; d < 6; d++) await hours.locator(`input[name=day_${d}]`).uncheck();
  await hours.locator("input[name=day_0]").check();
  await hours.locator("input[name=day_6]").check();
  await hours.locator("button[type=submit]").click();
  await expect(hours.locator("[role=status]")).toBeVisible();
  expect(await sql(`select weekday from "AvailabilityWindow" where "companyId" = $1 order by weekday`, [branchId])).toEqual([{ weekday: 0 }, { weekday: 6 }]);

  // سلسلة اعتماد للشركة: معتمدوها منها، وتنطبق على وظائفها فقط
  await admin.goto(`${SETTINGS}/approvals`);
  const chain = admin.locator("section", { has: admin.locator("h2", { hasText: "سلسلة جديدة" }) }).locator("form");
  await chain.locator("input[name=nameAr]").fill(`سلسلة الشركة ${id}`);
  await chain.locator("input[name=nameEn]").fill(`Company chain ${id}`);
  await chain.locator("select[name=companyId]").selectOption(branchId);
  const step = chain.locator("li[data-policy-step] select").first();
  await expect(step.locator("option", { hasText: `sout ${id}` })).toHaveCount(0);
  await step.selectOption({ label: `sfin ${id}` });
  await chain.locator('button:has-text("إنشاء السلسلة")').click();
  await expect(admin.locator("details[data-policy]", { hasText: `سلسلة الشركة ${id}` })).toBeVisible();
  const submit = async (page: Page, name: string) => {
    const job = await createDraftJob(page, name);
    await page.click('button:has-text("إرسال للاعتماد")');
    await expect.poll(async () => (await sql(`select status from "Job" where id = $1`, [job]))[0].status).toBe("PENDING_APPROVAL");
    return sql(`select "policyNameEn" from "ApprovalRequest" where "jobId" = $1`, [job]);
  };
  expect(await submit(mgr, `SC${id}`)).toEqual([{ policyNameEn: `Company chain ${id}` }]);
  const fin = await newPage(browser);
  await login(fin, mail("sfin"), "staff-pass-1");
  const waiting = () => fin.locator("[data-approval-card]", { hasText: `SC${id}` }).filter({ visible: true });
  await fin.goto("/ar/dashboard/approvals");
  await expect(waiting()).toHaveCount(1);
  // من نُقل إلى شركة أخرى لا يرى طلبات شركته السابقة
  await sql(`update "User" set "companyId" = 'company_default' where email = $1`, [mail("sfin")]);
  await fin.reload();
  await expect(fin.locator("h1").filter({ visible: true })).toBeVisible();
  await expect(waiting()).toHaveCount(0);

  // تغيير اللغة يبقي الشركة المعروضة، وشركة غير معروفة لا تعرض إعدادات المجموعة بدلها
  await admin.goto(`${SETTINGS}/emails?company=${branchId}`);
  await admin.locator("header a", { hasText: "English" }).click();
  await admin.waitForURL(new RegExp(`/en/.*company=${branchId}`));
  await expect(admin.locator('details[data-event="application.received"] [data-scope="own"]').filter({ visible: true })).toHaveText("Company setting");
  await admin.goto(`${SETTINGS}/emails?company=unknown`);
  await expect(admin.locator("details[data-event]").filter({ visible: true })).toHaveCount(0);
});
