import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createDraftJob, createUser, login, newPage, registerAndApply, stamp, waitForMail } from "./helpers";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const SETTINGS = "/ar/dashboard/settings/automation";

async function setRule(page: Page, key: string, mode: string) {
  await page.goto(SETTINGS);
  const form = page.locator(`form[data-rule=${key}]`);
  await form.locator("select[name=mode]").selectOption(mode);
  await form.locator('button:has-text("حفظ القاعدة")').click();
  await expect(form.locator("[role=status]")).toBeVisible();
}

async function runNow(page: Page) {
  await page.goto(SETTINGS);
  await page.click('button:has-text("فحص الآن")');
  await expect(page.getByText(/تم الفحص/)).toBeVisible();
}

test("jobs publish on schedule, close when filled or expired, and wrap up in one click", async ({ browser }) => {
  test.setTimeout(280_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Manager ${id}`, mail("mgr"), "manager-pass-1", "HR_MANAGER");

  // اعتماد وظيفة بموعد نشر قادم يجدولها ولا ينشرها
  const jobId = await createDraftJob(admin, id, { openings: "1", publishAt: `${day(5)}T09:00` });
  const jobUrl = `/ar/dashboard/jobs/${jobId}`;
  await admin.click('button:has-text("اعتماد وجدولة النشر")');
  await expect(admin.getByText(/ستُنشر تلقائيًا في/)).toBeVisible();
  await runNow(admin);
  await admin.goto(jobUrl);
  await expect(admin.getByText(/ستُنشر تلقائيًا في/)).toBeVisible();
  await expect(admin.getByText("عرض صفحة الوظيفة العامة")).toHaveCount(0);

  // تعديل الأخصائي لوظيفة معتمدة لم تُنشر يعيدها إلى المدير، فلا تُنشر قبل موعدها
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "recruiter-pass-1", "RECRUITER");
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "recruiter-pass-1");
  await rec.goto(`${jobUrl}/edit`);
  await rec.fill("input[name=publishAt]", "");
  await rec.click('button:has-text("حفظ")');
  await rec.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await expect(rec.getByText("بانتظار اعتماد مدير التوظيف.")).toBeVisible();
  await admin.goto(`${jobUrl}/edit`);
  await admin.fill("input[name=publishAt]", `${day(5)}T09:00`);
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await admin.click('button:has-text("اعتماد وجدولة النشر")');
  await expect(admin.getByText(/ستُنشر تلقائيًا في/)).toBeVisible();

  // موعد النشر بعد الإغلاق مرفوض، ثم يحين الموعد فتُنشر
  await admin.goto(`${jobUrl}/edit`);
  await admin.fill("input[name=closesAt]", day(2));
  await admin.click('button:has-text("حفظ")');
  await expect(admin.locator("form [role=alert]")).toContainText("موعد النشر بعد آخر موعد");
  await admin.fill("input[name=publishAt]", `${day(-1)}T09:00`);
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await runNow(admin);
  await admin.goto(jobUrl);
  const link = admin.getByText("عرض صفحة الوظيفة العامة");
  await expect(link).toBeVisible();
  const slug = (await link.getAttribute("href"))!.split("/careers/")[1];
  // يُغلق بعد يومين وبلا طلبات: تنبيه للفريق
  await waitForMail(admin, mail("mgr"), /طلبات قليلة على/);

  const applicant = (who: string) => ({ slug, name: `${who} ${id}`, email: mail(who), resume: "tests/fixtures/sample-cv.pdf", resident: "yes" as const, years: "4" });
  const hired = await registerAndApply(browser, applicant("hired"));
  const other = await registerAndApply(browser, applicant("other"));

  // قاعدة الشواغر في وضع الاقتراح: يُعيَّن المرشح فتنتظر الوظيفة قرارًا
  await setRule(admin, "job_filled", "SUGGEST");
  try {
    await admin.goto(`${jobUrl}/pipeline`);
    const appId = await admin.locator("li[data-card]", { hasText: `hired ${id}` }).getAttribute("data-card");
    await admin.goto(`/ar/dashboard/applications/${appId}`);
    await admin.fill("input[name=salary]", "15000");
    await admin.click('button:has-text("حفظ مسودة العرض")');
    await admin.click('button:has-text("اعتماد العرض وإرساله")');
    await waitForMail(admin, mail("hired"), /لديك عرض وظيفي/);
    await hired.goto("/ar/account");
    await hired.click('button:has-text("قبول العرض")');
    await waitForMail(admin, ADMIN.email, /رد على العرض الوظيفي/);

    await runNow(admin);
    await admin.goto(jobUrl);
    await expect(admin.getByText("المعيّنون 1 من 1")).toBeVisible();
    const pending = admin.locator("[data-automation=job_filled]");
    await expect(pending).toContainText("تنتظر قرار المدير");
    await admin.click('button:has-text("تنفيذ الآن")');
    await expect(pending).toHaveCount(0);
  } finally {
    await setRule(admin, "job_filled", "AUTO");
  }

  // أُغلقت الوظيفة، والاعتذار لمن بقي بضغطة واحدة
  await waitForMail(admin, mail("mgr"), /أُغلق التقديم على/);
  await other.goto(`/ar/careers/${slug}/apply`);
  await expect(other.locator('button:has-text("إرسال الطلب")')).toHaveCount(0);
  await admin.goto(jobUrl);
  await expect(admin.getByText(/المرشحين الذين ينتظرون ردًا: 1/)).toBeVisible();
  await admin.click('button:has-text("إرسال الاعتذار لبقية المرشحين")');
  await expect(admin.getByText(/المرشحين الذين ينتظرون ردًا/)).toHaveCount(0);
  await waitForMail(admin, mail("other"), /بخصوص طلبك|طلبك/);

  // إعادة النشر بعد الاكتمال لا تُغلق مرة أخرى للسبب نفسه، وانتهاء الموعد يغلقها
  await admin.click('button:has-text("إعادة")');
  await expect(link).toBeVisible();
  await runNow(admin);
  await admin.goto(jobUrl);
  await expect(link).toBeVisible();
  // تغيير الشواغر ثم إعادتها يبدأ حسابًا جديدًا، فتُغلق الوظيفة المكتملة من جديد
  for (const openings of ["2", "1"]) {
    await admin.goto(`${jobUrl}/edit`);
    await admin.fill("input[name=openings]", openings);
    await admin.click('button:has-text("حفظ")');
    await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  }
  await runNow(admin);
  await admin.goto(jobUrl);
  await expect(link).toHaveCount(0);
  await admin.click('button:has-text("إعادة النشر")');
  await expect(link).toBeVisible();
  await admin.goto(`${jobUrl}/edit`);
  await admin.fill("input[name=closesAt]", day(-1));
  await admin.fill("input[name=publishAt]", "");
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await runNow(admin);
  const log = admin.locator("li[data-run]", { hasText: id }).filter({ visible: true });
  await expect(log.filter({ hasText: "إغلاق الوظيفة عند انتهاء موعدها" })).toContainText("نُفّذ");
  await admin.goto(jobUrl);
  await expect(link).toHaveCount(0);

  // الإيقاف العام يمنع الفحص، وأخصائي التوظيف لا يصل إلى الإعدادات
  await admin.goto(SETTINGS);
  await admin.click('button:has-text("إيقاف الكل")');
  await expect(admin.getByText(/الأتمتة متوقفة/)).toBeVisible();
  await expect(admin.locator('button:has-text("فحص الآن")')).toHaveCount(0);
  await admin.click('button:has-text("استئناف")');
  await expect(admin.getByText("الأتمتة تعمل")).toBeVisible();
  await rec.goto(SETTINGS);
  await expect(rec).toHaveURL(/\/ar\/dashboard$/);
});
