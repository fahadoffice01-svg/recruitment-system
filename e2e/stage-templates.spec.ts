import { expect, test } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, stamp } from "./helpers";

test("stage templates shape new jobs, leave existing ones alone and lock after the first application", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Viewer ${id}`, mail("viewer"), "staff-pass-1", "INTERVIEWER");

  // قالب جديد: مراجعة، اختبار، مقابلة، مراجع
  const settings = "/ar/dashboard/settings/stages";
  await admin.goto(settings);
  const form = admin.locator("section", { has: admin.locator("h2", { hasText: "مسار جديد" }) }).locator("form");
  const row = (i: number) => form.locator("li[data-stage-row]").nth(i);
  await form.locator("input[name=nameAr]").fill(`مسار ${id}`);
  await form.locator("input[name=nameEn]").fill(`Pipeline ${id}`);
  await form.locator('button:has-text("إضافة مرحلة")').click();
  await row(2).locator("input").nth(0).fill("مقابلة");
  await row(2).locator("input").nth(1).fill("Task");
  await form.locator('button:has-text("إنشاء المسار")').click();
  await expect(form.locator("[role=alert]")).toContainText("مرحلتان بالاسم نفسه");
  await row(2).locator("input").nth(0).fill("مهمة عملية");
  await row(2).locator("select").selectOption("SCREENING");
  await form.locator('button[aria-label="نقل مهمة عملية لأعلى"]').click();
  await expect(row(1).locator("input").nth(0)).toHaveValue("مهمة عملية");
  await form.locator('button:has-text("إضافة مرحلة")').click();
  await row(3).locator("input").nth(0).fill("المراجع السرية");
  await row(3).locator("input").nth(1).fill("Backchannel");
  await row(3).locator("select").selectOption("SCREENING");
  await form.locator('button:has-text("إنشاء المسار")').click();
  const template = admin.locator("details[data-template]", { hasText: `مسار ${id}` });
  await expect(template).toContainText("جديد · مهمة عملية · مقابلة · المراجع السرية · عرض وظيفي · تعيين");

  // الوظيفة تأخذ القالب الافتراضي، ثم تُبدَّل مراحلها قبل وصول الطلبات
  const jobId = await createDraftJob(admin, id);
  // الصفحة السابقة تبقى مخفية في DOM، فنعدّ الظاهر فقط
  const stages = admin.locator("ol li").filter({ visible: true });
  await expect(stages).toHaveCount(7);
  await admin.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await admin.selectOption("select[name=stageTemplateId]", { label: `مسار ${id}` });
  await expect(admin.locator("[data-stage-preview]")).toContainText("مهمة عملية");
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await expect(stages).toHaveCount(6);
  const slug = await approveJob(admin);

  // تعديل القالب وحذفه لا يمسّ الوظيفة
  await admin.goto(settings);
  const stale = await newPage(browser);
  await login(stale, ADMIN.email, ADMIN.password);
  await stale.goto(settings);
  await template.locator("> summary").click();
  await template.locator("li[data-stage-row]").nth(1).locator("input").nth(0).fill("اختبار منزلي");
  await template.locator('button:has-text("حفظ")').click();
  await expect(template.locator("[role=status]")).toBeVisible();
  await expect(template.locator("> summary")).toContainText("اختبار منزلي");
  const old = stale.locator("details[data-template]", { hasText: `مسار ${id}` });
  await old.locator("> summary").click();
  await old.locator('button:has-text("حفظ")').click();
  await expect(old.locator("[role=alert]")).toContainText("عدّل زميل هذا المسار");
  admin.on("dialog", (d) => d.accept());
  await template.locator('button:has-text("حذف المسار")').click();
  await expect(template).toHaveCount(0);
  await expect(admin.locator("details[data-template]").first().locator('button:has-text("حذف المسار")')).toHaveCount(0);

  const edit = await newPage(browser);
  await login(edit, ADMIN.email, ADMIN.password);
  await edit.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await edit.selectOption("select[name=stageTemplateId]", { index: 1 });

  const name = `نورة ${id}`;
  const cand = await registerAndApply(browser, { slug, name, email: mail("cand"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  // وصل طلب بعد فتح نموذج التعديل
  await edit.click('button:has-text("حفظ")');
  await expect(edit.locator("form [role=alert]")).toContainText("وصل طلب إلى الوظيفة");
  await edit.reload();
  await expect(edit.getByText("مراحل المسار مقفلة")).toBeVisible();

  await admin.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  const card = admin.locator("li[data-card]", { hasText: name });
  const appId = await card.getAttribute("data-card");
  await expect(admin.locator("section[data-stage] h2")).toContainText(["جديد", "مهمة عملية", "مقابلة", "المراجع السرية", "عرض وظيفي", "تعيين"]);
  await card.locator("select").selectOption({ label: "المراجع السرية" });
  await expect(admin.locator("[aria-busy=true]")).toHaveCount(0);
  await cand.goto("/ar/account");
  await expect(cand.getByText("مراجعة الطلب")).toBeVisible();
  expect(await cand.content()).not.toContain("المراجع السرية");

  // جدولة مقابلة بعد مرحلة المراجع لا تعيد المرشح إلى مرحلة سابقة
  await admin.goto(`/ar/dashboard/applications/${appId}`);
  await admin.fill("input[name=scheduledAt]", `${new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)}T10:00`);
  await admin.fill("input[name=location]", "المكتب الرئيسي");
  await admin.check(`label:has-text("Viewer ${id}") input[name=interviewerIds]`);
  await admin.click('button:has-text("جدولة المقابلة")');
  await expect(admin.locator("li[data-interview]")).toHaveCount(1);
  await expect(admin.getByText("المرحلة: المراجع السرية")).toBeVisible();

  // أخصائي التوظيف يختار القوالب ولا يديرها
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "recruiter-pass-1", "RECRUITER");
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "recruiter-pass-1");
  await rec.goto(settings);
  await expect(rec).toHaveURL(/\/ar\/dashboard$/);
});
