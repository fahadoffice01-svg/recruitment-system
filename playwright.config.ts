import { defineConfig, devices } from "@playwright/test";

/**
 * اختبارات المسارات الكاملة على نسخة تعمل (docker compose up).
 * الرابط والحساب الإداري من متغيرات البيئة نفسها التي يستخدمها التطبيق.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://localhost:3000",
    locale: "ar",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    launchOptions: {
      ...(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {}),
      // جهة الهوية التجريبية بالاسم نفسه داخل Docker وفي المتصفح
      args: ["--host-resolver-rules=MAP idp 127.0.0.1"],
    },
  },
});
