import { Client } from "pg";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { totpCode, totpStep } from "../src/lib/totp";

export const ADMIN = {
  email: process.env.ADMIN_EMAIL || "admin@example.com",
  password: process.env.ADMIN_PASSWORD || "change-me-admin",
};
export const MAILPIT = process.env.E2E_MAILPIT_URL || "http://localhost:8025";
export const stamp = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

/** صفحة اختلف محتواها بين الخادم والمتصفح (React 418) تُبنى من جديد، فيضيع ما كُتب فيها قبل اكتمال التحميل: يفشل الاختبار */
function failOnRebuild(ctx: BrowserContext) {
  ctx.on("weberror", (e) => {
    if (/#418|[Hh]ydration/.test(e.error().message)) throw new Error(`${e.page()?.url()}: ${e.error().message}`);
  });
  return ctx;
}

export async function newPage(browser: Browser) {
  const ctx = failOnRebuild(await browser.newContext({ acceptDownloads: true }));
  return ctx.newPage();
}

export async function login(page: Page, email: string, password: string, locale = "ar") {
  await page.goto(`/${locale}/login`);
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", password);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/(dashboard|account)/);
}

export async function createUser(admin: Page, name: string, email: string, password: string, role: string) {
  await admin.goto("/ar/dashboard/users");
  await admin.fill("input[name=name]", name);
  await admin.fill("input[name=email]", email);
  await admin.fill("input[name=password]", password);
  await admin.locator("select[name=role]").first().selectOption(role);
  await admin.click('button:has-text("إضافة")');
  await expect(admin.getByText(email).first()).toBeVisible();
}

/** وظيفة منشورة بسؤالين: إقامة (إقصائي، الإجابة نعم) وسنوات خبرة (حد أدنى 2) */
export async function createPublishedJob(admin: Page, id: string) {
  const jobId = await createDraftJob(admin, id);
  return { jobId, slug: await approveJob(admin) };
}

export async function createDraftJob(admin: Page, id: string, plan: { openings?: string; publishAt?: string; weights?: [string, string] } = {}) {
  await admin.goto("/ar/dashboard/jobs/new");
  // بلا عدد شواغر حتى لا تُغلق الأتمتة الوظيفة بعد أول تعيين في الاختبارات الأخرى
  await admin.fill("input[name=openings]", plan.openings ?? "");
  if (plan.publishAt) await admin.fill("input[name=publishAt]", plan.publishAt);
  await admin.fill("input[name=titleAr]", `مهندس DevOps ${id}`);
  await admin.fill("input[name=titleEn]", `DevOps Engineer ${id}`);
  await admin.fill("input[name=location]", "جدة");
  await admin.fill("textarea[name=descriptionAr]", "نبحث عن مهندس DevOps لإدارة البنية التحتية وأنظمة النشر الآلي في الشركة.");
  await admin.fill("textarea[name=descriptionEn]", "We are looking for a DevOps engineer to run our infrastructure and CI/CD.");
  await admin.click('button:has-text("إضافة سؤال")');
  await admin.click('button:has-text("إضافة سؤال")');
  const f = admin.locator("fieldset");
  await f.nth(0).locator("input").nth(0).fill("هل تقيم في السعودية؟");
  await f.nth(0).locator("input").nth(1).fill("Do you live in Saudi Arabia?");
  await f.nth(0).locator("input").nth(2).fill("yes");
  await f.nth(0).locator("input[type=checkbox]").check();
  await f.nth(1).locator("input").nth(0).fill("كم سنة خبرتك في Kubernetes؟");
  await f.nth(1).locator("input").nth(1).fill("Years of Kubernetes experience?");
  await f.nth(1).locator("select").selectOption("NUMBER");
  await f.nth(1).locator("input").nth(2).fill("2");
  for (const [i, weight] of (plan.weights ?? []).entries()) await admin.locator("input[data-weight]").nth(i).fill(weight);
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(/dashboard\/jobs\/(?!new)[a-z0-9]+$/);
  return admin.url().split("/").pop()!;
}

/** من صفحة الوظيفة: اعتماد ونشر، ويعيد المسار العام */
export async function approveJob(admin: Page) {
  await admin.click('button:has-text("اعتماد ونشر")');
  const link = admin.getByText("عرض صفحة الوظيفة العامة");
  await expect(link).toBeVisible();
  return (await link.getAttribute("href"))!.split("/careers/")[1];
}

/** من صفحة الوظيفة: إغلاق المنشورة بسبب، أو إلغاء ما لم يُنشر */
export async function closeJob(page: Page, reason: "FILLED" | "ENOUGH_APPLICANTS" | "CANCELLED", note = "") {
  const form = page.locator("[data-close-job]").filter({ visible: true });
  await form.locator("summary").click();
  const select = form.locator("select[name=reason]");
  if (await select.count()) await select.selectOption(reason);
  if (note) await form.locator("textarea[name=note]").fill(note);
  await form.locator("button[type=submit]").click();
  await expect(form).toHaveCount(0);
}

/** تسجيل متقدم جديد من رابط التقديم ثم إرسال الطلب */
export async function registerAndApply(
  browser: Browser,
  opts: { slug: string; name: string; email: string; resume: string; resident: "yes" | "no"; years: string; source?: string },
) {
  // كل متقدم من عنوان مختلف، كما في الواقع: حد التسجيل 20 حسابًا في الساعة لكل عنوان
  const octet = () => 1 + Math.floor(Math.random() * 254);
  const ctx = failOnRebuild(await browser.newContext({ acceptDownloads: true, extraHTTPHeaders: { "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` } }));
  const page = await ctx.newPage();
  const apply = `/careers/${opts.slug}/apply${opts.source ? `?source=${opts.source}` : ""}`;
  await page.goto(`/ar/register?next=${encodeURIComponent(apply)}`);
  await page.fill("input[name=name]", opts.name);
  await page.fill("input[name=email]", opts.email);
  await page.fill("input[name=password]", "candidate-pass-1");
  await page.check("input[name=consent]");
  await page.click("button[type=submit]");
  await page.waitForURL(/\/careers\/[^?]+\/apply/);
  await page.setInputFiles("input[name=resume]", opts.resume);
  await page.check(`input[name^="q_"][value=${opts.resident}]`);
  await page.fill('input[type=number][name^="q_"]', opts.years);
  await page.check("input[name=consent]");
  await page.click('button:has-text("إرسال الطلب")');
  await page.waitForURL(/account\?applied=/);
  return page;
}

/** تعديل مباشر في قاعدة الاختبار، لتقديم الوقت فقط */
export async function sql(query: string, values: unknown[]) {
  const db = new Client({ connectionString: process.env.DATABASE_URL!.replace(/\?.*$/, "") });
  await db.connect();
  const { rows } = await db.query(query, values);
  await db.end();
  return rows;
}

/** فحص الأتمتة فورًا بدل انتظار الدورة التالية */
export async function runAutomationNow(admin: Page) {
  await admin.goto("/ar/dashboard/settings/automation");
  await admin.click('button:has-text("فحص الآن")');
  await expect(admin.getByText(/تم الفحص/)).toBeVisible();
}

type MailSummary = { ID: string; Subject: string; To: { Address: string }[]; Attachments: number };

/** ينتظر رسالة في Mailpit إلى عنوان معين ويطابق موضوعها */
export async function waitForMail(page: Page, to: string, subject: RegExp, timeoutMs = 30_000): Promise<MailSummary> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await page.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    if (res.ok()) {
      const body = (await res.json()) as { messages: MailSummary[] };
      const found = body.messages.find((m) => subject.test(m.Subject));
      if (found) return found;
    }
    await page.waitForTimeout(1000);
  }
  throw new Error(`no mail to ${to} matching ${subject}`);
}

/** تفعيل التحقق بخطوتين من صفحة أمان الحساب المفتوحة */
export async function enableMfa(page: Page, password: string) {
  await page.fill("[data-security=start] input[name=current]", password);
  await page.click("[data-security=start] button[type=submit]");
  const secret = (await page.locator("[data-secret]").innerText()).replace(/\s/g, "");
  await page.fill("[data-security=enable] input[name=code]", totpCode(secret, totpStep()));
  await page.click("[data-security=enable] button[type=submit]");
  await expect(page.locator("[data-codes] li")).toHaveCount(10);
  return { secret, codes: await page.locator("[data-codes] li").allInnerTexts() };
}
