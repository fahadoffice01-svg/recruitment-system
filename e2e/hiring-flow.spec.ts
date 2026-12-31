import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createPublishedJob, createUser, login, newPage, registerAndApply, stamp, waitForMail } from "./helpers";

/**
 * المسار الكامل: نشر وظيفة، تقديم متقدمَين، Kanban، بحث في السير، مقابلة وتقييم،
 * تأكيد المتقدم، عرض وظيفي وتعيين، رفض بسبب داخلي، ورسائل البريد في كل خطوة.
 */
test.describe.configure({ mode: "serial" });

const id = stamp();
const nameA = `أحمد ${id}`;
const nameB = `Lina ${id}`;
const emailA = `a-${id}@example.com`;
const emailB = `b-${id}@example.com`;
const ivName = `خالد ${id}`;
const ivEmail = `iv-${id}@example.com`;
let admin: Page, candA: Page, candB: Page;
let jobId: string, slug: string, appA: string, appB: string, interviewId: string;

const column = (page: Page, name: string) =>
  page.locator("section[data-stage]", { has: page.locator("h2", { hasText: name }) });

test("HR publishes a job and two candidates apply", async ({ browser }) => {
  admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, ivName, ivEmail, "interviewer-pass-1", "INTERVIEWER");
  ({ jobId, slug } = await createPublishedJob(admin, id));

  candA = await registerAndApply(browser, { slug, name: nameA, email: emailA, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4", source: "linkedin" });
  candB = await registerAndApply(browser, { slug, name: nameB, email: emailB, resume: "tests/fixtures/sample-cv.docx", resident: "yes", years: "3" });

  await waitForMail(candA, emailA, /استلمنا طلبك/);
});

test("Kanban moves candidates by drag and drop and by menu", async () => {
  await admin.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  await expect(column(admin, "جديد").locator("li[data-card]")).toHaveCount(2);
  const cardA = admin.locator("li[data-card]", { hasText: nameA });
  appA = (await cardA.getAttribute("data-card"))!;
  appB = (await admin.locator("li[data-card]", { hasText: nameB }).getAttribute("data-card"))!;

  await cardA.dragTo(column(admin, "فرز أولي").locator("ul"));
  await expect(column(admin, "فرز أولي").locator("li[data-card]", { hasText: nameA })).toBeVisible();
  await admin.locator("li[data-card]", { hasText: nameB }).locator("select").selectOption({ label: "مقابلة هاتفية" });
  await expect(column(admin, "مقابلة هاتفية").locator("li[data-card]", { hasText: nameB })).toBeVisible();
  // البطاقة تظهر في عمودها قبل اكتمال الحفظ، فننتظر انتهاءه قبل إعادة التحميل
  await expect(admin.locator("[aria-busy=true]")).toHaveCount(0);
  await admin.reload();
  await expect(column(admin, "فرز أولي").locator("li[data-card]", { hasText: nameA })).toBeVisible();
  await expect(column(admin, "مقابلة هاتفية").locator("li[data-card]", { hasText: nameB })).toBeVisible();
});

test("resume text search finds the right candidate", async () => {
  await admin.goto(`/ar/dashboard/candidates?job=${jobId}&q=Terraform`);
  await expect(admin.locator("tbody tr")).toHaveCount(1);
  await expect(admin.locator("tbody tr")).toContainText(nameA);
  await admin.goto(`/ar/dashboard/candidates?job=${jobId}&q=PostgreSQL`);
  await expect(admin.locator("tbody tr")).toHaveCount(1);
  await expect(admin.locator("tbody tr")).toContainText(nameB);
});

test("rating, tags, notes and interview scheduling", async () => {
  await admin.goto(`/ar/dashboard/applications/${appA}`);
  await admin.click('button[aria-label="تقييم 4 من 5"]');
  await expect(admin.locator('button[aria-label="تقييم 4 من 5"]')).toHaveAttribute("aria-pressed", "true");
  await admin.fill("input[name=tag]", "backend");
  await admin.click("form:has(input[name=tag]) button");
  await expect(admin.getByText("backend", { exact: true })).toBeVisible();
  await admin.fill("textarea[name=body]", "مرشح قوي في البنية التحتية");
  await admin.click('button:has-text("إضافة ملاحظة")');
  await expect(admin.getByText("مرشح قوي في البنية التحتية")).toBeVisible();

  const ymd = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  await admin.selectOption("select[name=type]", "TECHNICAL");
  await admin.fill("input[name=scheduledAt]", `${ymd}T10:00`);
  await admin.fill("input[name=meetingUrl]", "http://insecure.example.com");
  await admin.check(`label:has-text("${ivName}") input[name=interviewerIds]`);
  await admin.click('button:has-text("جدولة المقابلة")');
  await expect(admin.locator("[role=alert]", { hasText: "https://" })).toBeVisible();
  await expect(admin.locator("input[name=scheduledAt]")).toHaveValue(`${ymd}T10:00`);

  await admin.fill("input[name=meetingUrl]", "https://meet.example.com/abc");
  await admin.click('button:has-text("جدولة المقابلة")');
  const interview = admin.locator("li[data-interview]").first();
  await expect(interview).toContainText("10:00");
  await expect(interview).toContainText(ivName);
  interviewId = (await interview.getAttribute("data-interview"))!;
  await expect(admin.getByText("المرحلة: مقابلة هاتفية")).toBeVisible();

  const ics = await admin.request.get(`/api/interviews/${interviewId}/ics`);
  expect(ics.status()).toBe(200);
  expect(await ics.text()).toContain(`DTSTART:${ymd.replace(/-/g, "")}T070000Z`);

  const invite = await waitForMail(admin, emailA, /دعوة لمقابلة/);
  expect(invite.Attachments).toBe(1);
  await waitForMail(admin, ivEmail, /دعوة لمقابلة/);
});

test("interviewer sees only assigned candidates and submits feedback", async ({ browser }) => {
  const iv = await newPage(browser);
  await login(iv, ivEmail, "interviewer-pass-1");
  await iv.goto("/ar/dashboard/interviews");
  await expect(iv.getByText(nameA)).toBeVisible();
  await expect(iv.getByText("بانتظار تقييمك")).toBeVisible();

  await iv.goto(`/ar/dashboard/applications/${appA}`);
  await expect(iv.getByText("تقييمك للمقابلة")).toBeVisible();
  const text = await iv.locator("body").innerText();
  expect(text).not.toContain("الملاحظات الداخلية");
  expect(text).not.toContain(emailA);
  const resume = await iv.getAttribute('a:has-text("تنزيل السيرة")', "href");
  expect((await iv.request.get(resume!)).status()).toBe(200);

  await iv.selectOption("select[name=rating]", "5");
  await iv.selectOption("select[name=recommendation]", "STRONG_YES");
  await iv.fill("textarea[name=strengths]", "خبرة ممتازة في Kubernetes");
  await iv.click('button:has-text("حفظ التقييم")');
  await expect(iv.getByText("تم حفظ التقييم")).toBeVisible();

  await iv.goto(`/ar/dashboard/applications/${appB}`);
  await expect(iv).toHaveURL(/\/ar\/dashboard$/);
  await iv.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  await expect(iv).toHaveURL(/\/ar\/dashboard$/);
});

test("candidate confirms, then asks for another time", async () => {
  await candA.goto("/ar/account");
  await expect(candA.locator("[data-interview]")).toContainText("مقابلة تقنية");
  await candA.click('button:has-text("تأكيد الحضور")');
  await expect(candA.getByText("مؤكدة")).toBeVisible();
  await candA.click('button:has-text("طلب تغيير الموعد")');
  await candA.fill("textarea[name=note]", "أفضل يوم الأحد بعد الظهر");
  await candA.click('button:has-text("إرسال الطلب")');
  await expect(candA.getByText("أرسلنا طلبك")).toBeVisible();
  expect((await candB.request.get(`/api/interviews/${interviewId}/ics`)).status()).toBe(404);
  await waitForMail(admin, ADMIN.email, /طلب تغيير موعد مقابلة/);
});

test("offer is approved, accepted and the candidate is hired", async () => {
  await admin.goto(`/ar/dashboard/applications/${appA}`);
  await expect(admin.getByText("خبرة ممتازة في Kubernetes")).toBeVisible();
  await expect(admin.getByText("أوصي بشدة")).toBeVisible();
  await expect(admin.getByText("أفضل يوم الأحد بعد الظهر")).toBeVisible();

  await admin.fill("input[name=salary]", "25000");
  await admin.click('button:has-text("حفظ مسودة العرض")');
  await expect(admin.getByText("اعتماد العرض وإرساله")).toBeVisible();
  await candA.reload();
  await expect(candA.locator("[data-interview]")).toBeVisible();
  expect(await candA.locator("body").innerText()).not.toContain("لديك عرض وظيفي");

  await admin.click('button:has-text("اعتماد العرض وإرساله")');
  await expect(admin.getByText("أُرسل للمتقدم")).toBeVisible();
  await waitForMail(candA, emailA, /لديك عرض وظيفي/);
  await candA.reload();
  await expect(candA.getByText("لديك عرض وظيفي")).toBeVisible();
  await expect(candA.getByText("25,000")).toBeVisible();
  await candA.click('button:has-text("قبول العرض")');
  await expect(candA.getByText("قبله المتقدم")).toBeVisible();
  await waitForMail(admin, ADMIN.email, /رد على العرض الوظيفي/);
});

test("rejection keeps the reason internal and sends a polite email", async () => {
  await admin.goto(`/ar/dashboard/applications/${appB}`);
  await admin.selectOption("select[name=reason]", "experience");
  await admin.fill("textarea[name=note]", "خبرة أقل من المطلوب");
  await admin.click('button:has-text("رفض المرشح")');
  await expect(admin.getByText("سبب الرفض: الخبرة غير كافية")).toBeVisible();

  await candB.goto("/ar/account");
  await expect(candB.getByText("لم يتم اختيارك")).toBeVisible();
  const text = await candB.locator("body").innerText();
  expect(text).not.toContain("الخبرة غير كافية");
  expect(text).not.toContain("خبرة أقل");
  await waitForMail(candB, emailB, /بخصوص طلبك/);

  await admin.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  await expect(column(admin, "تعيين").locator("li[data-card]", { hasText: nameA })).toBeVisible();
  await expect(admin.locator("li[data-card]", { hasText: nameB })).toHaveCount(0);
});

test("reports count the job, hires and sources", async () => {
  await admin.goto("/ar/dashboard/reports?period=30&jobs=all");
  const row = admin.locator("tr", { hasText: `مهندس DevOps ${id}` });
  await expect(row.locator("td").nth(1)).toHaveText("2");
  await expect(row.locator("td").nth(3)).toHaveText("1");
  await expect(admin.locator("tr", { hasText: "linkedin" })).toBeVisible();
});
