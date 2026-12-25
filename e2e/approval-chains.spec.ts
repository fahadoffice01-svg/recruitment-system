import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createDraftJob, createUser, login, newPage, registerAndApply, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

const INBOX = "/ar/dashboard/approvals";
const card = (page: Page, text: string) => page.locator("[data-approval-card]", { hasText: text }).filter({ visible: true });

async function decide(page: Page, text: string, button: string, comment = "") {
  await page.goto(INBOX);
  const item = card(page, text);
  if (comment) await item.locator("textarea").fill(comment);
  await item.locator(`button:has-text("${button}")`).click();
  await expect(item).toHaveCount(0);
}

test("approval chains route jobs and offers through every approver, with delegation and no self-approval", async ({ browser }) => {
  test.setTimeout(270_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);
  const open = async (who: string, name: string, role: string) => {
    await createUser(admin, `${name} ${id}`, mail(who), "staff-pass-1", role);
    const page = await newPage(browser);
    await login(page, mail(who), "staff-pass-1");
    return page;
  };
  const lead = await open("lead", "Lead", "INTERVIEWER");
  const finance = await open("fin", "Finance", "INTERVIEWER");
  const deputy = await open("dep", "Deputy", "INTERVIEWER");
  const mgr = await open("mgr", "Manager", "HR_MANAGER");
  const rec = await open("rec", "Recruiter", "RECRUITER");

  // قسم خاص بالاختبار حتى لا تنطبق السلاسل على اختبارات أخرى تعمل في الوقت نفسه
  await admin.goto("/ar/dashboard/departments");
  await admin.fill("input[name=nameAr]", `قسم ${id}`);
  await admin.fill("input[name=nameEn]", `Dept ${id}`);
  await admin.locator("form", { has: admin.locator("input[name=nameAr]") }).locator("button[type=submit]").click();
  await expect(admin.getByText(`قسم ${id}`).first()).toBeVisible();

  const createPolicy = async (kind: string, approvers: string[]) => {
    await admin.goto("/ar/dashboard/settings/approvals");
    const form = admin.locator("section", { has: admin.locator("h2", { hasText: "سلسلة جديدة" }) }).locator("form");
    await form.locator("input[name=nameAr]").fill(`سلسلة ${kind} ${id}`);
    await form.locator("input[name=nameEn]").fill(`Chain ${kind} ${id}`);
    await form.locator("select[name=kind]").selectOption(kind);
    // قد يسبق اسم الشركة اسم القسم إن تعددت الشركات
    const department = form.locator("select[name=departmentId]");
    await department.selectOption((await department.locator("option", { hasText: `قسم ${id}` }).getAttribute("value"))!);
    for (const [i, label] of approvers.entries()) {
      if (i > 1) await form.locator('button:has-text("إضافة معتمد")').click();
      await form.locator("li[data-policy-step] select").nth(i).selectOption({ label });
    }
    await form.locator('button:has-text("إنشاء السلسلة")').click();
    await expect(admin.locator("details[data-policy]", { hasText: `سلسلة ${kind} ${id}` })).toBeVisible();
  };
  await createPolicy("JOB", ["المدير المباشر", `Finance ${id}`, "مدير التوظيف"]);
  await createPolicy("OFFER", ["مدير التوظيف", `Finance ${id}`]);

  // وظيفة بلا مدير مباشر لا تُرسل، ثم تُحدد
  const jobId = await createDraftJob(mgr, id);
  const jobUrl = `/ar/dashboard/jobs/${jobId}`;
  const edit = async (page: Page, fill: () => Promise<unknown>) => {
    await page.goto(`${jobUrl}/edit`);
    await fill();
    await page.click('button:has-text("حفظ")');
    await page.waitForURL(new RegExp(`/jobs/${jobId}$`));
  };
  await edit(mgr, () => mgr.selectOption("select[name=departmentId]", { label: `قسم ${id}` }));
  await expect(mgr.getByText("وتحتاج مديرًا مباشرًا")).toBeVisible();
  await expect(mgr.locator('button:has-text("إرسال للاعتماد")')).toHaveCount(0);
  await edit(mgr, () => mgr.selectOption("select[name=hiringManagerId]", { label: `Lead ${id}` }));
  // مدير التوظيف لا يستطيع تجاوز السلسلة
  await expect(mgr.locator('button:has-text("اعتماد ونشر")')).toHaveCount(0);
  await mgr.click('button:has-text("إرسال للاعتماد")');
  await waitForMail(mgr, mail("lead"), /وظيفة تنتظر اعتمادك/);
  await finance.goto(INBOX);
  await expect(card(finance, id)).toHaveCount(0);

  // الرفض يحتاج سببًا ويعيدها مسودة، ثم تُرسل من جديد
  await lead.goto(INBOX);
  await card(lead, id).locator('button:has-text("رفض وإعادة")').click();
  await expect(card(lead, id).locator("[role=alert]")).toContainText("اكتب سبب الرفض");
  await decide(lead, id, "رفض وإعادة", "العدد غير كافٍ");
  await waitForMail(mgr, mail("mgr"), /لم يُعتمد الطلب/);
  await mgr.goto(jobUrl);
  await expect(mgr.getByText("العدد غير كافٍ")).toBeVisible();
  await mgr.click('button:has-text("إرسال للاعتماد")');
  await expect(mgr.locator("[data-step=PENDING]").filter({ visible: true })).toContainText(`Lead ${id}`);

  // المعتمد المتأخر: تذكير، ثم يستطيع مديره البت أيضًا
  const lateBy = (hours: number) =>
    sql(`UPDATE "ApprovalStep" SET "activatedAt" = $1 WHERE status = 'PENDING' AND "requestId" IN (SELECT id FROM "ApprovalRequest" WHERE "jobId" = $2 AND status = 'PENDING')`, [
      new Date(Date.now() - hours * 3_600_000).toISOString().slice(0, 19),
      jobId,
    ]);
  await lateBy(25);
  await runAutomationNow(admin);
  await waitForMail(admin, mail("lead"), /تذكير: طلب ينتظر اعتمادك/);
  await admin.goto("/ar/dashboard/users");
  const leadRow = admin.locator("tr", { hasText: mail("lead") });
  await leadRow.locator("input[name=managerEmail]").fill(mail("dep"));
  await leadRow.locator('button:has-text("تحديث")').click();
  await admin.waitForLoadState("networkidle");
  await lateBy(73);
  await runAutomationNow(admin);
  await waitForMail(admin, mail("dep"), /تصعيد: طلب تأخر اعتماده/);
  await deputy.goto(INBOX);
  await expect(card(deputy, id)).toBeVisible();
  await decide(lead, id, "موافقة");
  await expect(lead.getByText("لا يوجد ما ينتظر قرارك.")).toBeVisible();

  // تعديل الراتب بعد موافقة أولى يعيد السلسلة من أولها، ولو عدّله زميل لا يصير المدير معتمدًا لطلبه
  await edit(rec, () => rec.fill("input[name=salaryMax]", "18000"));
  await mgr.goto(jobUrl);
  await expect(mgr.locator('button:has-text("سحب الطلب للتعديل")')).toBeVisible();
  await expect(mgr.locator('button:has-text("إعادة إلى المسودة")')).toHaveCount(0);
  await expect(mgr.locator("[data-step=PENDING]").filter({ visible: true })).toContainText(`Lead ${id}`);
  await decide(lead, id, "موافقة");

  // المالية تنيب زميلًا
  await finance.goto(INBOX);
  await expect(card(finance, id)).toContainText("18,000");
  await finance.selectOption("select[name=delegateId]", { label: `Deputy ${id}` });
  await finance.fill("input[name=until]", new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10));
  await finance.click('button:has-text("حفظ الإنابة")');
  await expect(finance.getByText("تم الحفظ.")).toBeVisible();
  await decide(deputy, id, "موافقة");

  // مقدّم الطلب مدير توظيف، ولا يعتمد طلبه. يعتمده مدير النظام
  await mgr.goto(INBOX);
  await expect(card(mgr, id)).toHaveCount(0);
  // ولا يعتمده من ينيبه مقدّم الطلب
  await mgr.selectOption("select[name=delegateId]", { label: `Deputy ${id}` });
  await mgr.fill("input[name=until]", new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10));
  await mgr.click('button:has-text("حفظ الإنابة")');
  await expect(mgr.getByText("تم الحفظ.")).toBeVisible();
  await deputy.goto(INBOX);
  await expect(card(deputy, id)).toHaveCount(0);
  await decide(admin, id, "موافقة");
  await waitForMail(mgr, mail("mgr"), /اكتمل الاعتماد/);
  await mgr.goto(jobUrl);
  const link = mgr.getByText("عرض صفحة الوظيفة العامة");
  const slug = (await link.getAttribute("href"))!.split("/careers/")[1];

  // بعد النشر لا يُرفع الراتب المعتمد دون السلسلة
  await mgr.goto(`${jobUrl}/edit`);
  await mgr.fill("input[name=salaryMax]", "30000");
  await mgr.click('button:has-text("حفظ")');
  await expect(mgr.locator("form [role=alert]")).toContainText("يحتاج سلسلة اعتماد");

  // العرض: لا يُرسل قبل موافقة الجميع، ثم يُرسل بعد آخر موافقة
  const name = `سلمى ${id}`;
  const cand = await registerAndApply(browser, { slug, name, email: mail("cand"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  await rec.goto(`${jobUrl}/pipeline`);
  const appId = await rec.locator("li[data-card]", { hasText: name }).getAttribute("data-card");
  await rec.goto(`/ar/dashboard/applications/${appId}`);
  await rec.fill("input[name=salary]", "17500");
  await rec.click('button:has-text("حفظ مسودة العرض")');
  await waitForMail(rec, mail("mgr"), /عرض وظيفي ينتظر اعتمادك/);
  await mgr.goto(`/ar/dashboard/applications/${appId}`);
  await expect(mgr.locator('button:has-text("اعتماد العرض وإرساله")')).toHaveCount(0);
  await decide(mgr, name, "موافقة");
  await cand.goto("/ar/account");
  await expect(cand.getByText("لديك عرض وظيفي")).toHaveCount(0);
  await decide(finance, name, "موافقة");
  await waitForMail(cand, mail("cand"), /لديك عرض وظيفي/);

  // السلاسل لمدير النظام فقط
  await mgr.goto("/ar/dashboard/settings/approvals");
  await expect(mgr).toHaveURL(/\/ar\/dashboard$/);
  await admin.goto("/ar/dashboard/settings/approvals");
  for (const kind of ["JOB", "OFFER"]) {
    const policy = admin.locator("details[data-policy]", { hasText: `سلسلة ${kind} ${id}` });
    await policy.locator("summary").click();
    await policy.locator('button:has-text("حذف السلسلة")').click();
    await expect(policy).toHaveCount(0);
  }
});
