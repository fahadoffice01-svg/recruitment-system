import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { ADMIN, MAILPIT, createPublishedJob, createUser, login, newPage, registerAndApply, stamp, waitForMail } from "./helpers";

test.describe.configure({ mode: "serial" });

async function resetLink(page: Page, email: string) {
  const mail = await waitForMail(page, email, /إعادة تعيين كلمة المرور|Reset your password/);
  const body = (await (await page.request.get(`${MAILPIT}/api/v1/message/${mail.ID}`)).json()) as { Text: string };
  return new URL(body.Text.match(/https?:\/\/\S+reset-password\?token=[\w-]+/)![0]);
}

test("password reset works once, ends old sessions and never reveals accounts", async ({ browser }) => {
  const id = stamp();
  const email = `reset-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Reset ${id}`, email, "old-password-1", "RECRUITER");
  const old = await newPage(browser);
  await login(old, email, "old-password-1");

  const page = await newPage(browser);
  const ask = async (address: string) => {
    await page.goto("/ar/login");
    await page.click('a:has-text("نسيت كلمة المرور؟")');
    await page.waitForURL(/forgot-password/);
    await page.fill("input[name=email]", address);
    await page.click('button:has-text("إرسال الرابط")');
    return page.locator("[role=status]").innerText();
  };
  const unknown = await ask(`nobody-${id}@example.com`);
  expect(await ask(email)).toBe(unknown);

  const link = await resetLink(page, email);
  const submit = async (password: string, confirm = password) => {
    await page.fill("input[name=password]", password);
    await page.fill("input[name=confirm]", confirm);
    await page.click('button:has-text("حفظ كلمة المرور")');
  };
  await page.goto(link.pathname + link.search);
  await submit("new-password-1", "different-one-1");
  await expect(page.locator("[role=alert]", { hasText: "غير متطابقتين" })).toBeVisible();
  await submit("new-password-1");
  await expect(page.getByText("تم تغيير كلمة المرور")).toBeVisible();

  await old.goto("/ar/dashboard");
  await expect(old).toHaveURL(/\/ar\/login/);
  await login(old, email, "new-password-1");

  await page.goto(link.pathname + link.search);
  await submit("another-pass-1");
  await expect(page.locator("[role=alert]", { hasText: "غير صالح" })).toBeVisible();
});

test("work queue, stuck candidates and bulk actions", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId, slug } = await createPublishedJob(admin, id);
  const names = [`سارة ${id}`, `Omar ${id}`, `نورة ${id}`];
  const mails = names.map((_, i) => `bulk${i}-${id}@example.com`);
  for (const [i, name] of names.entries()) {
    await registerAndApply(browser, { slug, name, email: mails[i], resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" });
  }

  const db = new Client({ connectionString: process.env.DATABASE_URL!.replace(/\?.*$/, "") });
  await db.connect();
  await db.query(
    `UPDATE "Application" a SET "stageEnteredAt" = '2000-01-01' FROM "CandidateProfile" p, "User" u WHERE a."profileId" = p.id AND p."userId" = u.id AND u.email = $1`,
    [mails[0]],
  );
  await db.end();

  await admin.goto("/ar/dashboard");
  await expect(admin.locator('[data-queue="stuck"]')).toContainText(names[0]);
  await expect(admin.locator('[data-queue="newApplications"]')).toBeVisible();

  const list = `/ar/dashboard/candidates?job=${jobId}`;
  await admin.goto(`${list}&queue=stuck`);
  await expect(admin.locator("tbody tr")).toHaveCount(1);
  await expect(admin.locator("tbody tr")).toContainText("يوم عمل");

  const pick = (name: string) => admin.locator("tr", { hasText: name }).locator("input[name=ids]").check();
  const bar = admin.locator("[data-bulk-bar]");
  await admin.goto(list);
  await admin.check("input[data-select-all]");
  await expect(bar).toContainText("المحدد: 3");
  await expect(bar.locator("select[name=stageId] option", { hasText: "تعيين" })).toHaveCount(0);
  await bar.locator("select[name=stageId]").selectOption({ label: "فرز أولي" });
  await bar.locator("button").click();
  await expect(admin.locator("[role=status]")).toContainText("تم التنفيذ على 3");
  await expect(admin.locator("tbody tr", { hasText: "فرز أولي" })).toHaveCount(3);
  await admin.goto(`${list}&queue=stuck`);
  await expect(admin.getByText("لا توجد نتائج")).toBeVisible();
  await expect(admin.locator("tbody tr")).toHaveCount(0);

  await admin.goto(list);
  await pick(names[1]);
  await bar.locator("select[name=operation]").selectOption("tag");
  await bar.locator("input[name=tag]").fill(`bulk-${id}`);
  await bar.locator("button").click();
  await expect(admin.locator("tr", { hasText: names[1] })).toContainText(`bulk-${id}`);

  admin.on("dialog", (d) => d.accept());
  await pick(names[1]);
  await pick(names[2]);
  await bar.locator("select[name=operation]").selectOption("reject");
  await bar.locator("select[name=reason]").selectOption("experience");
  await bar.locator("button").click();
  await expect(admin.locator("[role=status]")).toContainText("تم التنفيذ على 2");
  await waitForMail(admin, mails[1], /بخصوص طلبك/);
  await waitForMail(admin, mails[2], /بخصوص طلبك/);

  // المرفوض لا يُرفض مرتين ولا تصله رسالة ثانية
  await pick(names[1]);
  await bar.locator("select[name=reason]").selectOption("other");
  await bar.locator("button").click();
  await expect(admin.locator("[role=status]")).toContainText("تم تخطي 1");
});
