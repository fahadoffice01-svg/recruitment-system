import { expect, test } from "@playwright/test";
import { ADMIN, createUser, login, newPage, stamp } from "./helpers";

test("guests are sent to login and wrong passwords are refused", async ({ page }) => {
  await page.goto("/ar/dashboard");
  await expect(page).toHaveURL(/\/ar\/login/);
  await page.fill("input[name=email]", ADMIN.email);
  await page.fill("input[name=password]", "wrong-password");
  await page.click("button[type=submit]");
  await expect(page.locator("[role=alert]", { hasText: "غير صحيحة" })).toBeVisible();
});

test("roles are enforced and deactivation ends access", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await expect(admin).toHaveURL(/\/ar\/dashboard$/);
  const recruiter = `rec-${id}@example.com`;
  await createUser(admin, `Recruiter ${id}`, recruiter, "recruiter-pass-1", "RECRUITER");

  const rec = await newPage(browser);
  await login(rec, recruiter, "recruiter-pass-1", "en");
  await rec.goto("/en/dashboard/users");
  await expect(rec).toHaveURL(/\/en\/dashboard$/);

  await admin.goto("/ar/dashboard/users");
  await admin.locator("tr", { hasText: recruiter }).locator('button:has-text("تعطيل")').click();
  await expect(admin.locator("tr", { hasText: recruiter }).locator('button:has-text("تفعيل")')).toBeVisible();
  await rec.goto("/en/dashboard");
  await expect(rec).toHaveURL(/\/login/);
});

test("candidates stay out of the dashboard and get locked out after repeated failures", async ({ browser }) => {
  const email = `cand-${stamp()}@example.com`;
  const page = await newPage(browser);
  await page.goto("/ar/register");
  await page.fill("input[name=name]", "Candidate");
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", "candidate-pass-1");
  await page.check("input[name=consent]");
  await page.click("button[type=submit]");
  await expect(page).toHaveURL(/\/ar\/account$/);
  await page.goto("/ar/dashboard");
  await expect(page).toHaveURL(/\/ar\/account$/);

  const other = await newPage(browser);
  await other.goto("/ar/login");
  for (let i = 0; i < 6; i++) {
    await other.fill("input[name=email]", email);
    await other.fill("input[name=password]", "bad-password-x");
    await other.click("button[type=submit]");
    await other.waitForTimeout(800);
  }
  await expect(other.locator("[role=alert]", { hasText: "محاولات كثيرة" })).toBeVisible();
});
