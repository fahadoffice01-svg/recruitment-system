import { expect, test, type Page } from "@playwright/test";
import { totpCode, totpStep } from "../src/lib/totp";
import { ADMIN, createUser, enableMfa, login, newPage, sql, stamp, waitForMail } from "./helpers";

const alert = (page: Page, text: string) => expect(page.locator("[role=alert]", { hasText: text }).filter({ visible: true })).toBeVisible();

test("staff two-step sign-in: enrolment, single-use codes, recovery, reset and password change", async ({ browser }) => {
  test.setTimeout(150_000);
  const email = `mfa-${stamp()}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, "Recruiter MFA", email, "recruiter-pass-1", "RECRUITER");

  const page = await newPage(browser);
  const other = await newPage(browser);
  await login(page, email, "recruiter-pass-1");
  await login(other, email, "recruiter-pass-1");
  await page.getByRole("link", { name: "أمان الحساب" }).click();
  await page.waitForURL(/account\/security/);

  // التفعيل بكلمة المرور ثم برمز صحيح، وينهي كل الجلسات
  await page.fill("[data-security=start] input[name=current]", "not-my-password");
  await page.click("[data-security=start] button[type=submit]");
  await alert(page, "كلمة المرور الحالية غير صحيحة");
  const { secret, codes } = await enableMfa(page, "recruiter-pass-1");
  await other.goto("/ar/dashboard");
  await expect(other).toHaveURL(/\/ar\/login/);
  const [stored] = await sql(`select "mfaSecret" s, "mfaRecovery" r from "User" where email=$1`, [email]);
  expect(stored.s).not.toContain(secret);
  expect(stored.r).not.toContain(codes[0]);
  await waitForMail(admin, email, /تغيير في أمان حسابك/);
  await page.getByRole("button", { name: "حفظت الرموز" }).click();
  await page.waitForURL(/\/ar\/login/);

  const password = async (p: Page, value = "recruiter-pass-1") => {
    // إرسال قبل اكتمال التحميل يعيد الصفحة بحقول فارغة
    await p.goto("/ar/login", { waitUntil: "networkidle" });
    await p.fill("input[name=email]", email);
    await p.fill("input[name=password]", value);
    await p.press("input[name=password]", "Enter");
  };
  const code = async (p: Page, value: string) => {
    await p.fill("input[name=code]", value);
    await p.press("input[name=code]", "Enter");
  };

  // كلمة المرور وحدها لا تكفي، والرمز المستخدم لا يعمل ثانية
  await password(page);
  await expect(page.locator("input[name=code]")).toBeVisible();
  await page.goto("/ar/dashboard");
  await expect(page).toHaveURL(/\/ar\/login/);
  const used = Number((await sql(`select "mfaLastStep" s from "User" where email=$1`, [email]))[0].s);
  await password(page);
  await code(page, totpCode(secret, used));
  await alert(page, "الرمز غير صحيح");
  const next = totpCode(secret, Math.max(used + 1, totpStep()));
  await code(page, next);
  await page.waitForURL(/\/ar\/dashboard/);
  await password(other);
  await code(other, next);
  await alert(other, "الرمز غير صحيح");

  // الرمز الاحتياطي مرة واحدة، ولو كُتب بلا فواصل
  await code(other, codes[0].replace(/-/g, "").toLowerCase());
  await other.waitForURL(/\/ar\/dashboard/);
  const third = await newPage(browser);
  await password(third);
  await code(third, codes[0]);
  await alert(third, "الرمز غير صحيح");
  await page.goto("/ar/account/security");
  await expect(page.getByText("بقيت 9 رموز احتياطية")).toBeVisible();

  // رموز جديدة تلغي السابقة
  await page.fill("[data-security=manage] input[name=current]", "recruiter-pass-1");
  await page.fill("[data-security=manage] input[name=code]", codes[1]);
  await page.getByRole("button", { name: "رموز احتياطية جديدة" }).click();
  await expect(page.locator("[data-codes] li")).toHaveCount(10);
  await code(third, codes[2]);
  await alert(third, "الرمز غير صحيح");

  // خمس محاولات خاطئة تقفل الخطوة الثانية، ويصل صاحب الحساب تنبيه
  await expect(async () => {
    await code(third, "000000");
    await expect(third.locator("[role=alert]", { hasText: "محاولات كثيرة" })).toBeVisible({ timeout: 700 });
  }).toPass({ timeout: 30_000 });
  expect(await sql(`select l.id from "ActivityLog" l join "User" u on u.id=l."entityId" where u.email=$1 and l.action='auth.mfa_locked'`, [email])).toHaveLength(1);

  // مدير النظام يعيد الضبط لمن فقد هاتفه، فتنتهي الجلسات وتكفي كلمة المرور
  admin.on("dialog", (d) => d.accept());
  await admin.goto(`/ar/dashboard/users?q=${email}`);
  const row = admin.locator("tr", { hasText: email }).filter({ visible: true });
  await row.getByRole("button", { name: "إعادة ضبط التحقق بخطوتين" }).click();
  await expect(row.getByText("التحقق بخطوتين مفعّل")).toHaveCount(0);
  await page.goto("/ar/dashboard");
  await expect(page).toHaveURL(/\/ar\/login/);
  await password(page);
  await page.waitForURL(/\/ar\/dashboard/);

  // تغيير كلمة المرور
  await page.goto("/ar/account/security");
  await page.fill("[data-security=password] input[name=current]", "recruiter-pass-1");
  await page.fill("[data-security=password] input[name=password]", "recruiter-pass-2");
  await page.fill("[data-security=password] input[name=confirm]", "recruiter-pass-2");
  await page.click("[data-security=password] button[type=submit]");
  await page.waitForURL(/login\?changed=1/);
  await expect(page.getByText("تغيّرت كلمة المرور. سجّل الدخول من جديد.")).toBeVisible();
  await password(page);
  await alert(page, "غير صحيحة");
  await password(page, "recruiter-pass-2");
  await page.waitForURL(/\/ar\/dashboard/);
});

test("applicants change their password but have no staff two-step setup", async ({ browser }) => {
  const page = await newPage(browser);
  await page.goto("/ar/register");
  await page.fill("input[name=name]", "Candidate");
  await page.fill("input[name=email]", `sec-${stamp()}@example.com`);
  await page.fill("input[name=password]", "candidate-pass-1");
  await page.check("input[name=consent]");
  await page.click("button[type=submit]");
  await page.waitForURL(/\/ar\/account$/);
  await page.goto("/ar/account/profile");
  await page.getByRole("link", { name: "تغيير كلمة المرور" }).click();
  await page.waitForURL(/account\/security/);
  await expect(page.locator("[data-security=password]")).toBeVisible();
  await expect(page.locator("[data-security=start]")).toHaveCount(0);
});
