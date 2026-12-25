import { expect, test } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, stamp } from "./helpers";

test("scorecards are independent, locked once shared, and keep their criteria", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "recruiter-pass-1", "RECRUITER");
  await createUser(admin, `Viewer-A ${id}`, mail("iva"), "interviewer-pass-1", "INTERVIEWER");

  const jobId = await createDraftJob(admin, id);
  const slug = await approveJob(admin);
  const criteria = admin.locator("li[data-criterion]");
  await admin.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await admin.click('button:has-text("استخدام معايير مقترحة")');
  await expect(criteria).toHaveCount(5);
  while ((await criteria.count()) > 2) await criteria.last().locator("button").click();
  // اسم مكرر مرفوض
  await criteria.nth(1).locator("input").nth(0).fill("المعرفة التقنية");
  await admin.click('button:has-text("حفظ")');
  await expect(admin.locator("form [role=alert]")).toContainText("معياران بالاسم نفسه");
  await criteria.nth(1).locator("input").nth(0).fill("حل المشكلات");
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await expect(admin.getByText("حل المشكلات")).toBeVisible();

  const name = `سارة ${id}`;
  await registerAndApply(browser, { slug, name, email: mail("cand"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  await admin.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  const appId = (await admin.locator("li[data-card]", { hasText: name }).getAttribute("data-card"))!;
  const url = `/ar/dashboard/applications/${appId}`;

  // المقيّمان: مقيّم وأخصائي توظيف
  await admin.goto(url);
  await admin.fill("input[name=scheduledAt]", `${new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)}T10:00`);
  await admin.fill("input[name=location]", "المكتب الرئيسي");
  await admin.check(`label:has-text("Viewer-A ${id}") input[name=interviewerIds]`);
  await admin.check(`label:has-text("Recruiter ${id}") input[name=interviewerIds]`);
  await admin.click('button:has-text("جدولة المقابلة")');
  await expect(admin.locator("li[data-interview]")).toHaveCount(1);

  const iv = await newPage(browser);
  const rec = await newPage(browser);
  await login(iv, mail("iva"), "interviewer-pass-1");
  await login(rec, mail("rec"), "recruiter-pass-1");
  type P = typeof iv;
  const pick = (p: P, label: string, value: string) => p.locator("li[data-interview] label", { hasText: label }).locator("select").selectOption(value);
  const save = (p: P) => p.click('button:has-text("حفظ التقييم")');
  const fill = async (p: P, technical: string, solving: string, note: string) => {
    await pick(p, "المعرفة التقنية", technical);
    await pick(p, "حل المشكلات", solving);
    await p.selectOption("select[name=rating]", "4");
    await p.selectOption("select[name=recommendation]", "YES");
    await p.fill("textarea[name=strengths]", note);
  };

  await iv.goto(url);
  await fill(iv, "5", "na", `ملاحظة أولى ${id}`);
  await save(iv);
  await expect(iv.getByText("تم حفظ التقييم")).toBeVisible();
  // ما دام وحيدًا يمكن تعديله
  await fill(iv, "5", "4", `ملاحظة معدلة ${id}`);
  await save(iv);
  await expect(iv.locator("[data-score-summary] tr", { hasText: "حل المشكلات" })).toContainText("4 من 5 (1)");

  // أخصائي التوظيف المسند لا يرى تقييم زميله ولا متوسطه قبل إرسال تقييمه، وغير المسند يراه
  await admin.goto(url);
  await expect(admin.getByText(`ملاحظة معدلة ${id}`)).toBeVisible();
  await rec.goto(url);
  await expect(rec.getByText("يوجد تقييم من زميل")).toBeVisible();
  expect(await rec.content()).not.toContain(`ملاحظة معدلة ${id}`);
  await expect(rec.locator("[data-score-summary]")).toHaveCount(0);

  // ولا يلتف على ذلك بإزالة نفسه من المقيّمين
  const edit = rec.locator("li[data-interview] details");
  await edit.locator("summary").click();
  await edit.locator(`label:has-text("Recruiter ${id}") input`).uncheck();
  await edit.locator('button:has-text("حفظ التعديل")').click();
  await expect(edit.locator("[role=alert]")).toContainText("لا يمكنك إزالة نفسك");
  await rec.reload();
  expect(await rec.content()).not.toContain(`ملاحظة معدلة ${id}`);

  // تغيّر المعايير أثناء فتح النموذج: رسالة ومعايير محدّثة دون فقد النص
  await fill(rec, "2", "na", `رأي مختلف ${id}`);
  await admin.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await criteria.nth(1).locator("input").nth(0).fill("التواصل");
  await criteria.nth(1).locator("input").nth(1).fill("Communication");
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await save(rec);
  await expect(rec.locator("li[data-interview] [role=alert]")).toContainText("تغيّرت معايير الوظيفة");
  await expect(rec.locator("textarea[name=strengths]")).toHaveValue(`رأي مختلف ${id}`);
  await pick(rec, "المعرفة التقنية", "2");
  await pick(rec, "التواصل", "na");
  await save(rec);

  // بعد الإرسال يظهر الجميع، مع إبراز التباعد وبقاء المعيار القديم في التقييم الأول
  await expect(rec.getByText(`ملاحظة معدلة ${id}`)).toBeVisible();
  const row = (label: string) => rec.locator("[data-score-summary] tr", { hasText: label });
  await expect(row("المعرفة التقنية")).toContainText("3.5 من 5 (2)");
  await expect(row("المعرفة التقنية")).toContainText("آراء متباعدة");
  await expect(row("حل المشكلات")).toContainText("4 من 5 (1)");
  await expect(row("التواصل")).toContainText("لم يُقيَّم");

  // صفحة المقيّم القديمة ما زالت تعرض النموذج: الخادم يرفض، ثم إضافة واحدة
  await iv.selectOption("select[name=rating]", "1");
  await iv.fill("textarea[name=strengths]", `نص لم يُحفظ ${id}`);
  await save(iv);
  await expect(iv.locator("li[data-interview] [role=alert]")).toContainText("انسخ ما كتبته");
  await expect(iv.locator("textarea[name=strengths]")).toHaveValue(`نص لم يُحفظ ${id}`);
  await iv.reload();
  await expect(iv.getByText(`رأي مختلف ${id}`)).toBeVisible();
  await iv.fill("textarea[name=addendum]", `إضافة ${id}`);
  await iv.click('button:has-text("حفظ الإضافة")');
  await expect(iv.getByText(`إضافة ${id}`)).toBeVisible();
  await expect(iv.locator("textarea[name=addendum]")).toHaveCount(0);
  await expect(iv.locator("[data-feedback]", { hasText: `ملاحظة معدلة ${id}` })).toContainText("★★★★");
});
