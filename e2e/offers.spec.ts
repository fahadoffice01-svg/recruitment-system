import { expect, test, type Page } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

test("offers above the range need a reason and another approver, expire without rejecting anyone and can be extended", async ({ browser }) => {
  test.setTimeout(280_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Manager ${id}`, mail("mgr"), "staff-pass-1", "HR_MANAGER");
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "staff-pass-1", "RECRUITER");
  const jobId = await createDraftJob(admin, id);
  await admin.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await admin.fill("input[name=salaryMin]", "10000");
  await admin.fill("input[name=salaryMax]", "15000");
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  const slug = await approveJob(admin);
  const names = [`سارة ${id}`, `Omar ${id}`];
  const candidates: Page[] = [];
  for (const [i, name] of names.entries()) {
    candidates.push(await registerAndApply(browser, { slug, name, email: mail(`c${i}`), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" }));
  }
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "staff-pass-1");
  await rec.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  const apps: string[] = [];
  for (const name of names) apps.push((await rec.locator("li[data-card]", { hasText: name }).getAttribute("data-card"))!);
  const mgr = await newPage(browser);
  await login(mgr, mail("mgr"), "staff-pass-1");

  // ضمن النطاق: الاعتماد المعتاد من مدير التوظيف
  await rec.goto(`/ar/dashboard/applications/${apps[1]}`);
  await rec.fill("input[name=salary]", "15000");
  await expect(rec.locator("textarea[name=rangeReason]")).toHaveCount(0);
  await rec.click('button:has-text("حفظ مسودة العرض")');
  await expect(rec.locator("[data-offer=DRAFT]")).toBeVisible();
  await mgr.goto(`/ar/dashboard/applications/${apps[1]}`);
  await expect(mgr.locator('button:has-text("اعتماد العرض وإرساله")')).toBeVisible();

  // فوق النطاق: سبب مكتوب، ولا يعتمده من جهّزه ولو كان مدير توظيف
  await mgr.goto(`/ar/dashboard/applications/${apps[0]}`);
  await mgr.fill("input[name=salary]", "18000");
  await expect(mgr.locator("[data-range]")).toContainText("يتجاوز نطاق الوظيفة");
  await mgr.fill("textarea[name=rangeReason]", `خبرة نادرة ${id}`);
  await mgr.click('button:has-text("حفظ مسودة العرض")');
  await expect(mgr.getByText(`سبب تجاوز النطاق: خبرة نادرة ${id}`)).toBeVisible();
  await expect(mgr.locator('button:has-text("اعتماد العرض وإرساله")')).toHaveCount(0);
  // رفع النطاق الآن لا يُسقط الاعتماد
  await mgr.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await mgr.fill("input[name=salaryMax]", "18000");
  await mgr.click('button:has-text("حفظ")');
  await expect(mgr.locator("form [role=alert]")).toContainText("لا يُعدّل نطاق الراتب");
  await mgr.goto("/ar/dashboard/approvals");
  await expect(mgr.locator("[data-approval-card]", { hasText: names[0] })).toHaveCount(0);
  await admin.goto("/ar/dashboard/approvals");
  const card = admin.locator("[data-approval-card]", { hasText: names[0] });
  await expect(card).toContainText("10,000 – 15,000 SAR");
  await expect(card).toContainText(`خبرة نادرة ${id}`);
  await card.locator('button:has-text("موافقة")').click();
  await expect(card).toHaveCount(0);
  await waitForMail(admin, mail("c0"), /لديك عرض وظيفي/);

  // المرشح يرى المهلة، ولا يرى النطاق ولا السبب
  const candidate = candidates[0];
  await candidate.goto("/ar/account");
  await expect(candidate.getByText("آخر وقت للرد")).toBeVisible();
  const html = await candidate.content();
  expect(html).not.toContain("خبرة نادرة");
  expect(html).not.toContain("15,000");

  // تذكير قبل يوم، ثم انتهاء دون رفض
  const accept = candidate.locator('button:has-text("قبول العرض")');
  await expect(accept).toBeVisible();
  await sql(`UPDATE "Offer" SET "sentAt" = now() - interval '3 days', "expiresAt" = now() + interval '10 hours' WHERE "applicationId" = $1`, [apps[0]]);
  await runAutomationNow(admin);
  await waitForMail(admin, mail("c0"), /تذكير: عرضك/);
  await sql(`UPDATE "Offer" SET "expiresAt" = now() - interval '1 minute' WHERE "applicationId" = $1`, [apps[0]]);
  // الصفحة مفتوحة من قبل الانتهاء
  await accept.click();
  await expect(candidate.getByText("انتهت مهلة هذا العرض")).toBeVisible();
  await runAutomationNow(admin);
  await waitForMail(admin, ADMIN.email, new RegExp(`انتهت مهلة العرض دون رد: ${names[0]}`));
  await rec.goto(`/ar/dashboard/candidates?job=${jobId}&queue=expired`);
  await expect(rec.locator("tbody tr")).toHaveCount(1);

  // التمديد بالشروط نفسها لا يحتاج اعتمادًا
  await rec.goto(`/ar/dashboard/applications/${apps[0]}`);
  await expect(rec.locator("[data-offer=EXPIRED]")).toBeVisible();
  await rec.click('button:has-text("تمديد المهلة")');
  await expect(rec.locator("[data-offer=SENT]")).toBeVisible();
  await waitForMail(admin, mail("c0"), /مددنا مهلة عرضك/);
  await candidate.goto("/ar/account");
  await accept.click();
  await expect(candidate.getByText("انتهت مهلة هذا العرض")).toHaveCount(0);
  await waitForMail(admin, ADMIN.email, new RegExp(`رد على العرض الوظيفي: ${names[0]}`));
});
