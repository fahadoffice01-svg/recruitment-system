import { expect, test } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

test("stage requirements hold candidates back until documents are accepted or waived", async ({ browser }) => {
  test.setTimeout(280_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "staff-pass-1", "RECRUITER");
  await createUser(admin, `Viewer ${id}`, mail("viewer"), "staff-pass-1", "INTERVIEWER");

  // مستند إلزامي في المرحلة الأولى، وتحقق داخلي في المقابلة
  await admin.goto("/ar/dashboard/settings/stages");
  const form = admin.locator("section", { has: admin.locator("h2", { hasText: "مسار جديد" }) }).locator("form");
  await form.locator("input[name=nameAr]").fill(`مسار ${id}`);
  await form.locator("input[name=nameEn]").fill(`Pipeline ${id}`);
  await expect(form.locator("details[data-requirements]")).toHaveCount(2);
  for (const [i, ar, en, type] of [[0, "المؤهل الدراسي", "Degree certificate", "DOCUMENT"], [1, "المراجع المهنية", "Reference check", "CHECK"]] as const) {
    const box = form.locator("details[data-requirements]").nth(i);
    await box.locator("summary").click();
    await box.locator('button:has-text("إضافة بند")').click();
    await box.locator("input").nth(0).fill(ar);
    await box.locator("input").nth(1).fill(en);
    await box.locator("select").selectOption(type);
  }
  await form.locator('button:has-text("إنشاء المسار")').click();
  await expect(admin.locator("details[data-template]", { hasText: `مسار ${id}` })).toHaveCount(1);
  const jobId = await createDraftJob(admin, id);
  await admin.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await admin.selectOption("select[name=stageTemplateId]", { label: `مسار ${id}` });
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await expect(admin.getByText("المؤهل الدراسي").filter({ visible: true })).toBeVisible();
  const slug = await approveJob(admin);

  const name = `سارة ${id}`;
  const cand = await registerAndApply(browser, { slug, name, email: mail("cand"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" });
  const other = await registerAndApply(browser, { slug, name: `Omar ${id}`, email: mail("other"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" });
  await runAutomationNow(admin);
  await waitForMail(admin, mail("cand"), /مستندات مطلوبة/);

  // المتقدم يرى مستنده، ولا يرى التحقق الداخلي
  await cand.goto("/ar/account");
  const doc = cand.locator("li[data-document]");
  await expect(doc).toHaveAttribute("data-document", "MISSING");
  expect(await cand.content()).not.toContain("المراجع المهنية");
  await doc.locator("input[type=file]").setInputFiles("e2e/fixtures/fake.pdf");
  await doc.locator("button").click();
  await expect(doc.locator("[role=alert]")).toContainText("ليس PDF");
  await doc.locator("input[type=file]").setInputFiles("tests/fixtures/sample-cv.pdf");
  await doc.locator("button").click();
  await expect(doc).toHaveAttribute("data-document", "SUBMITTED");
  const href = (await doc.locator("a").getAttribute("href"))!;
  expect((await cand.request.get(href)).status()).toBe(200);
  expect((await other.request.get(href)).status()).toBe(404);

  // المرفوع قبل قبوله لا يكفي للانتقال، فرديًا أو جماعيًا
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "staff-pass-1");
  await rec.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  const card = rec.locator("li[data-card]", { hasText: name });
  const appId = (await card.getAttribute("data-card"))!;
  await expect(card.locator("[data-card-missing]")).toContainText("ينقصه 1");
  await card.locator("select").selectOption({ label: "مقابلة" });
  await expect(rec.locator("p[role=alert]")).toContainText("أكمل البنود الإلزامية");
  await rec.goto(`/ar/dashboard/candidates?job=${jobId}&queue=documents`);
  await expect(rec.locator("tbody tr")).toHaveCount(1);

  // طلب بديل بسبب، ثم صفحة قديمة لا تقبل الملف الجديد دون رؤيته
  const app = `/ar/dashboard/applications/${appId}`;
  const item = rec.locator("li[data-requirement]", { hasText: "المؤهل الدراسي" });
  await rec.goto(app);
  await expect(item.getByText("استثناء")).toHaveCount(0);
  const stale = await newPage(browser);
  await login(stale, mail("rec"), "staff-pass-1");
  await item.locator("summary", { hasText: "طلب بديل" }).click();
  await item.locator("textarea").fill("الختم غير واضح");
  await item.locator('button:has-text("تأكيد")').click();
  await expect(item).toHaveAttribute("data-requirement", "REJECTED");
  await waitForMail(admin, mail("cand"), /نحتاج نسخة أخرى/);
  await cand.goto("/ar/account");
  await expect(doc).toContainText("الختم غير واضح");
  await doc.locator("input[type=file]").setInputFiles("tests/fixtures/sample-cv.pdf");
  await doc.locator("button").click();
  await expect(doc).toHaveAttribute("data-document", "SUBMITTED");
  await stale.goto(app);
  await doc.locator("input[type=file]").setInputFiles("tests/fixtures/sample-cv.pdf");
  await doc.locator("button").click();
  await expect.poll(async () => (await sql(`SELECT count(*)::int AS n FROM "ActivityLog" WHERE "action" = 'document.uploaded' AND "entityId" = $1`, [appId]))[0].n).toBe(3);
  const old = stale.locator("li[data-requirement]", { hasText: "المؤهل الدراسي" });
  await old.locator('button:has-text("قبول")').click();
  await expect(old.locator("[role=alert]")).toContainText("تغيّر هذا البند");
  await expect(old).toHaveAttribute("data-requirement", "SUBMITTED");
  await rec.goto(app);
  await item.locator('button:has-text("قبول")').click();
  await expect(item).toHaveAttribute("data-requirement", "ACCEPTED");
  await rec.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  await card.locator("select").selectOption({ label: "مقابلة" });
  await expect(rec.locator("[aria-busy=true]")).toHaveCount(0);
  await expect(card.locator("[data-card-missing]")).toContainText("ينقصه 1");

  // المقيّم لا يصل إلى المستند، والعرض ينتظر التحقق أو استثناءه من المدير
  const viewer = await newPage(browser);
  await login(viewer, mail("viewer"), "staff-pass-1");
  expect((await viewer.request.get(href)).status()).toBe(404);
  await rec.goto(app);
  await expect(rec.locator("[data-offer-blocked]")).toBeVisible();
  await admin.goto(app);
  const check = admin.locator("li[data-requirement]", { hasText: "المراجع المهنية" });
  await check.locator("summary", { hasText: "استثناء" }).click();
  await check.locator("textarea").fill("مرشح داخلي معروف");
  await check.locator('button:has-text("تأكيد")').click();
  await expect(check).toHaveAttribute("data-requirement", "WAIVED");
  await admin.fill("input[name=salary]", "12000");
  await admin.click('button:has-text("حفظ مسودة العرض")');
  // التراجع بعد تجهيز المسودة يمنع إرسالها
  await expect(admin.locator('button:has-text("اعتماد العرض وإرساله")')).toBeVisible();
  await rec.reload();
  await rec.locator("li[data-requirement]", { hasText: "المراجع المهنية" }).locator('button:has-text("تراجع")').click();
  await expect(rec.locator("li[data-requirement]", { hasText: "المراجع المهنية" })).toHaveAttribute("data-requirement", "MISSING");
  await admin.click('button:has-text("اعتماد العرض وإرساله")');
  await expect(admin.locator("[data-offer-blocked]")).toBeVisible();
  await rec.locator("li[data-requirement]", { hasText: "المراجع المهنية" }).locator('button:has-text("تم التحقق")').click();
  await expect(rec.locator("li[data-requirement]", { hasText: "المراجع المهنية" })).toHaveAttribute("data-requirement", "ACCEPTED");
  await admin.goto(app);
  await admin.click('button:has-text("اعتماد العرض وإرساله")');
  await expect(admin.locator("[data-offer=SENT]")).toBeVisible();
  await check.locator('button:has-text("تراجع")').click();
  await expect(check.locator("[role=alert]")).toContainText("أُرسل العرض");

  // تذكير من لم يرفع بعد مهلته
  await sql(`UPDATE "AutomationRun" SET "finishedAt" = now() - interval '3 days' WHERE "ruleKey" = 'documents_missing' AND "jobId" = $1`, [jobId]);
  await runAutomationNow(admin);
  await waitForMail(admin, mail("other"), /تذكير بمستندات ناقصة/);
  await cand.goto("/ar/account");
  expect(await cand.content()).not.toContain("مرشح داخلي معروف");
});
