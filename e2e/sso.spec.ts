import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createUser, login, MAILPIT, newPage, stamp, enableMfa, sql } from "./helpers";
import { totpCode, totpStep } from "../src/lib/totp";

/** نسخة ثانية من النظام يُلزم فيها الدخول الموحد (docker-compose.e2e.yml) */
const STRICT = process.env.E2E_SSO_URL || "http://localhost:3001";

async function sso(page: Page, sub: string, email: string, opts: { verified?: boolean; base?: string; locale?: string } = {}) {
  await page.goto(`${opts.base ?? ""}/${opts.locale ?? "ar"}/login`);
  await page.getByRole("button", { name: /دخول فريق العمل|Staff sign-in/ }).click();
  await page.fill("input[name=as_sub]", sub);
  await page.fill("input[name=as_email]", email);
  if (opts.verified === false) await page.uncheck("input[name=as_verified]");
  await page.click("button[name=ok]");
}

/** موظف بلا كلمة مرور */
async function addStaff(admin: Page, id: string) {
  const email = `sso-${id}@example.com`;
  await createUser(admin, `SSO ${id}`, email, "", "RECRUITER");
  return email;
}

const refused = (page: Page, text: string) => expect(page.locator("[role=alert]", { hasText: text })).toBeVisible();

test("a confirmed identity links once to the staff account, and unlinking ends its session", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const email = await addStaff(admin, id);

  const staff = await newPage(browser);
  await sso(staff, `u-${id}`, email, { verified: false });
  await refused(staff, "لم تؤكد جهة الدخول بريدك");
  await staff.goto("/ar/dashboard");
  await expect(staff).toHaveURL(/\/login/);

  await sso(staff, `u-${id}`, email.toUpperCase(), { locale: "en" });
  await expect(staff).toHaveURL(/localhost:\d+\/en\/dashboard$/);
  // بعد الربط لا يهم البريد، فالمعرّف ثابت
  const again = await newPage(browser);
  await sso(again, `u-${id}`, `renamed-${id}@example.com`, { verified: false });
  await expect(again).toHaveURL(/\/ar\/dashboard$/);

  // موظف جديد أخذ البريد نفسه لا يرث الحساب
  const other = await newPage(browser);
  await sso(other, `other-${id}`, email);
  await refused(other, "مربوط بهوية أخرى");

  await admin.goto(`/ar/dashboard/users?q=${encodeURIComponent(email)}`);
  const row = admin.locator("tr", { hasText: email });
  await expect(row.getByText("مربوط بالدخول الموحد")).toBeVisible();
  admin.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: "فك الربط" }).click();
  await expect(row.getByText("مربوط بالدخول الموحد")).toBeHidden();
  await staff.goto("/en/dashboard");
  await expect(staff).toHaveURL(/\/login/);

  // ربط الهوية نفسها من جديد لا يعيد الجلسات التي أُنهيت
  await sso(again, `u-${id}`, email);
  await expect(again).toHaveURL(/\/ar\/dashboard$/);
  await staff.goto("/en/dashboard");
  await expect(staff).toHaveURL(/\/login/);

  // حساب معطّل لا يدخل بهوية صحيحة
  await row.getByRole("button", { name: "تعطيل" }).click();
  await expect(row.getByRole("button", { name: "تفعيل" })).toBeVisible();
  await sso(staff, `u-${id}`, email);
  await refused(staff, "لا يوجد حساب موظف نشط");
});

test("an email sent only through userinfo links the account", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const email = await addStaff(admin, id);
  const staff = await newPage(browser);
  await sso(staff, `userinfo-${id}`, email);
  await expect(staff).toHaveURL(/\/ar\/dashboard$/);
});

test("strangers, applicants and cancelled sign-ins get no access", async ({ browser }) => {
  const id = stamp();
  const page = await newPage(browser);
  await sso(page, `ghost-${id}`, `ghost-${id}@example.com`);
  await refused(page, "لا يوجد حساب موظف نشط");

  const applicant = `sso-cand-${id}@example.com`;
  const cand = await newPage(browser);
  await cand.goto("/ar/register");
  await cand.fill("input[name=name]", "Candidate");
  await cand.fill("input[name=email]", applicant);
  await cand.fill("input[name=password]", "candidate-pass-1");
  await cand.check("input[name=consent]");
  await cand.click("button[type=submit]");
  await expect(cand).toHaveURL(/\/ar\/account$/);
  await sso(page, `cand-${id}`, applicant);
  await refused(page, "لا يوجد حساب موظف نشط");

  await page.goto("/ar/login");
  await page.getByRole("button", { name: /دخول فريق العمل/ }).click();
  await page.click("button[name=deny]");
  await refused(page, "تعذر الدخول بحساب الشركة");
});

test("when SSO is required only applicants and the emergency admin use passwords", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const email = `sso-strict-${id}@example.com`;
  await createUser(admin, `Strict ${id}`, email, "recruiter-pass-1", "RECRUITER");
  const optional = await newPage(browser);
  await login(optional, email, "recruiter-pass-1");

  const page = await newPage(browser);
  await page.goto(`${STRICT}/ar/login`);
  await expect(page.getByText("كلمة المرور أعلاه للمتقدمين فقط")).toBeVisible();
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", "wrong-password");
  await page.press("input[name=password]", "Enter");
  await refused(page, "غير صحيحة");
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", "recruiter-pass-1");
  await page.press("input[name=password]", "Enter");
  await refused(page, "حسابات الموظفين تدخل بحساب الشركة");

  // جلسة كلمة المرور المفتوحة قبل الإلزام لا تعمل بعده
  await optional.goto(`${STRICT}/ar/dashboard`);
  await expect(optional).toHaveURL(/3001\/ar\/login/);

  await sso(page, `strict-${id}`, email, { base: STRICT });
  await expect(page).toHaveURL(`${STRICT}/ar/dashboard`);

  const alerts = async () => {
    const results = await Promise.all(['subject:"الطوارئ"', 'subject:"Emergency account"'].map((s) => page.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${ADMIN.email}" ${s}`)}`)));
    return (await Promise.all(results.map((r) => r.json()))).reduce((sum, body) => sum + body.messages_count, 0);
  };
  const before = await alerts();
  // حساب الطوارئ يلزمه التحقق بخطوتين: لا صفحة ولا إجراء ولا ملف قبل تفعيله
  await sql(`update "User" set email=$1 where email='emergency@example.com'`, [`emergency-${id}@example.com`]);
  await createUser(admin, `Emergency ${id}`, "emergency@example.com", "emergency-pass-1", "ADMIN");
  const emergency = await newPage(browser);
  const enter = async () => {
    await emergency.goto(`${STRICT}/ar/login`, { waitUntil: "networkidle" });
    await emergency.fill("input[name=email]", "emergency@example.com");
    await emergency.fill("input[name=password]", "emergency-pass-1");
    await emergency.press("input[name=password]", "Enter");
  };
  await enter();
  await expect(emergency).toHaveURL(`${STRICT}/ar/account/security`);
  await expect(emergency.getByText("تطلب الشركة التحقق بخطوتين")).toBeVisible();
  await emergency.goto(`${STRICT}/ar/dashboard/users`);
  await expect(emergency).toHaveURL(`${STRICT}/ar/account/security`);
  const { secret } = await enableMfa(emergency, "emergency-pass-1");
  await enter();
  await emergency.fill("input[name=code]", totpCode(secret, totpStep() + 1));
  await emergency.press("input[name=code]", "Enter");
  await expect(emergency).toHaveURL(`${STRICT}/ar/dashboard`);
  await expect.poll(alerts, { timeout: 30_000 }).toBe(before + 2);
});
