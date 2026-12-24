import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ADMIN, createPublishedJob, login, newPage, registerAndApply, stamp, waitForMail } from "./helpers";

test("candidate portal: validation, knockout, resume privacy, withdraw and account deletion", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { slug } = await createPublishedJob(admin, id);

  // الزائر يُطلب منه الدخول ثم يعود إلى نموذج التقديم
  const guest = await newPage(browser);
  await guest.goto(`/ar/careers/${slug}`);
  await guest.click('a:has-text("قدّم الآن")');
  await expect(guest).toHaveURL(/login\?next=/);

  // ملف بامتداد PDF ومحتوى غير PDF يُرفض، والإجابات تبقى
  const email = `c1-${id}@example.com`;
  const c1 = await newPage(browser);
  await c1.goto(`/ar/register?next=${encodeURIComponent(`/careers/${slug}/apply`)}`);
  await c1.fill("input[name=name]", "نورة المتقدمة");
  await c1.fill("input[name=email]", email);
  await c1.fill("input[name=password]", "candidate-pass-1");
  await c1.check("input[name=consent]");
  await c1.click("button[type=submit]");
  await c1.waitForURL(/\/careers\/[^?]+\/apply$/);
  await c1.setInputFiles("input[name=resume]", "e2e/fixtures/fake.pdf");
  await c1.check('input[name^="q_"][value=yes]');
  await c1.fill('input[type=number][name^="q_"]', "4");
  await c1.check("input[name=consent]");
  await c1.click('button:has-text("إرسال الطلب")');
  await expect(c1.locator("[role=alert]", { hasText: "PDF أو DOCX" })).toBeVisible();
  await expect(c1.locator('input[type=number][name^="q_"]')).toHaveValue("4");
  await c1.setInputFiles("input[name=resume]", "tests/fixtures/sample-cv.pdf");
  await c1.click('button:has-text("إرسال الطلب")');
  await c1.waitForURL(/account\?applied=/);
  await expect(c1.getByText("قيد المراجعة")).toBeVisible();
  await expect(c1.getByText("المرحلة: مراجعة الطلب")).toBeVisible();
  await waitForMail(admin, ADMIN.email, /طلب جديد/);

  await c1.goto(`/ar/careers/${slug}/apply`);
  await expect(c1.getByText("سبق أن تقدمت").first()).toBeVisible();

  // تنزيل السيرة لصاحبها فقط
  await c1.goto("/ar/account/profile");
  const [download] = await Promise.all([c1.waitForEvent("download"), c1.click('a:has-text("تنزيل")')]);
  expect(readFileSync((await download.path())!).equals(readFileSync("tests/fixtures/sample-cv.pdf"))).toBe(true);
  const resumeHref = (await c1.getAttribute('a:has-text("تنزيل")', "href"))!;
  await expect(c1.getByText("مرفقة بطلب قائم")).toBeVisible();
  await c1.fill("input[name=phone]", "abc");
  await c1.click('button:has-text("حفظ")');
  await expect(c1.getByText("رقم الجوال غير صحيح")).toBeVisible();

  // متقدم ثانٍ يُستبعد تلقائيًا
  const email2 = `c2-${id}@example.com`;
  const c2 = await registerAndApply(browser, { slug, name: "Omar", email: email2, resume: "tests/fixtures/sample-cv.pdf", resident: "no", years: "1" });
  await expect(c2.getByText("لم يتم اختيارك")).toBeVisible();
  await expect(c2.getByText("لا تطابق متطلبات")).toBeVisible();

  expect((await c2.request.get(resumeHref)).status()).toBe(404);
  expect((await (await browser.newContext()).request.get(new URL(resumeHref, c1.url()).toString())).status()).toBe(401);
  expect((await admin.request.get(resumeHref)).status()).toBe(200);

  await c1.goto("/ar/account");
  await c1.click('button:has-text("سحب الطلب")');
  await expect(c1.getByText("مسحوب")).toBeVisible();

  // حذف الحساب يتطلب كتابة البريد نفسه
  await c2.goto("/ar/account/profile");
  await c2.fill("input[name=confirm]", "wrong@example.com");
  await c2.click('button:has-text("حذف حسابي نهائيًا")');
  await expect(c2.getByText("لا يطابق بريد حسابك")).toBeVisible();
  await c2.fill("input[name=confirm]", email2);
  await c2.click('button:has-text("حذف حسابي نهائيًا")');
  await expect(c2).toHaveURL(/\/ar$/);
  await c2.goto("/ar/login");
  await c2.fill("input[name=email]", email2);
  await c2.fill("input[name=password]", "candidate-pass-1");
  await c2.click("button[type=submit]");
  await expect(c2.locator("[role=alert]", { hasText: "غير صحيحة" })).toBeVisible();
});
