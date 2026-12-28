import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, closeJob, createDraftJob, approveJob, createUser, login, newPage, registerAndApply, sql, stamp, waitForMail } from "./helpers";

const PAGE = "/ar/dashboard/integrations/webhooks";
// اسم المستقبل داخل شبكة الاختبار، وما وصله يُقرأ من جهاز الاختبار
const RECEIVER = "http://receiver:9500";
type Received = { url: string; headers: Record<string, string>; body: string };

async function received(page: Page, path: string): Promise<Received[]> {
  return ((await (await page.request.get("http://localhost:9500/")).json()) as Received[]).filter((r) => r.url === path);
}

const sign = (secret: string, r: Received) => `v1,${createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${r.headers["webhook-id"]}.${r.headers["webhook-timestamp"]}.${r.body}`).digest("base64")}`;

async function add(page: Page, name: string, url: string, events: string[]) {
  await page.goto(PAGE);
  const form = page.locator("form", { has: page.locator("input[name=url]") }).first();
  await form.locator("input[name=name]").fill(name);
  await form.locator("input[name=url]").fill(url);
  for (const e of events) await form.locator(`input[value="${e}"]`).check();
  await form.getByRole("button", { name: "إضافة" }).click();
  return form;
}
const card = (page: Page, name: string) => page.locator("[data-webhook]", { has: page.locator("h2", { hasText: name }) }).filter({ visible: true });

test("another system is told about hiring events, signed and without personal data", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const path = `/200/${id}`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);

  for (const url of ["https://127.0.0.1/x", "https://localhost/x", "https://[::1]/x", "https://169.254.169.254/latest"]) {
    await add(admin, `Inside ${id}`, url, ["job.published"]);
    await expect(admin.getByText("هذا الرابط يشير إلى الشبكة الداخلية")).toBeVisible();
  }
  await add(admin, `Plain ${id}`, "http://example.com/x", ["job.published"]);
  await expect(admin.getByText("يجب أن يكون https كاملًا")).toBeVisible();

  await add(admin, `HR ${id}`, `${RECEIVER}${path}`, ["job.published", "job.closed", "application.created", "application.updated", "application.hired", "application.deleted"]);
  await expect(admin.getByText("انسخ سر التوقيع الآن")).toBeVisible();
  const secret = await admin.locator("[data-api-key]").innerText();
  expect(secret).toMatch(/^whsec_/);

  // تجربة موقّعة
  const hr = card(admin, `HR ${id}`);
  await hr.getByRole("button", { name: "إرسال تجربة" }).click();
  await expect(hr.getByText("وصلت التجربة")).toBeVisible();
  const [ping] = await received(admin, path);
  expect(JSON.parse(ping.body)).toMatchObject({ type: "ping" });
  expect(ping.headers["webhook-signature"]).toBe(sign(secret, ping));

  // سر جديد: التوقيعان معًا في فترة التداخل
  await hr.getByRole("button", { name: "سر جديد" }).click();
  await expect(hr.getByText("هذا السر الجديد")).toBeVisible();
  const next = await hr.locator("[data-api-key]").innerText();
  await admin.reload();
  expect(await admin.content()).not.toContain(next);
  await card(admin, `HR ${id}`).getByRole("button", { name: "إرسال تجربة" }).click();
  await expect(card(admin, `HR ${id}`).getByText("وصلت التجربة")).toBeVisible();
  const second = (await received(admin, path))[1];
  expect(second.headers["webhook-signature"].split(" ")).toEqual([sign(next, second), sign(secret, second)]);

  // مسار كامل: نشر، وطلب، وتغيّر مرحلة، وتعيين، وحذف حساب، وإغلاق
  const jobId = await createDraftJob(admin, id);
  const slug = await approveJob(admin);
  const email = `hook-${id}@example.com`;
  const cand = await registerAndApply(browser, { slug, name: `Hook Person ${id}`, email, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" });
  const [app] = await sql(`select id from "Application" where "jobId" = $1`, [jobId]);
  await sql(`update "Application" set "stageId" = (select id from "PipelineStage" where "jobId" = $2 order by "order" offset 1 limit 1) where id = $1`, [app.id, jobId]);
  await sql(`update "Application" set status = 'HIRED' where id = $1`, [app.id]);
  // تعديل لا يغيّر المرحلة ولا الحالة لا يُبلَّغ به
  await sql(`update "Application" set rating = 3, status = 'HIRED' where id = $1`, [app.id]);
  await cand.goto("/ar/account/profile");
  await cand.fill("input[name=confirm]", email);
  await cand.click('button:has-text("حذف حسابي نهائيًا")');
  await expect(cand).toHaveURL(/\/ar$/);
  await admin.goto(`/ar/dashboard/jobs/${jobId}`);
  await closeJob(admin, "ENOUGH_APPLICANTS");
  // العنوان لكل الشركات، فقد تصله أحداث وظائف أخرى
  const mine = async () => (await received(admin, path)).filter((r) => [jobId, app.id].includes(JSON.parse(r.body).data.id));
  await expect.poll(async () => (await mine()).map((r) => JSON.parse(r.body).type as string).sort(), { timeout: 30_000 }).toEqual(
    ["application.created", "application.deleted", "application.hired", "application.updated", "application.updated", "job.closed", "job.published"],
  );
  const events = await mine();
  for (const e of events) {
    expect(e.body + JSON.stringify(e.headers)).not.toMatch(new RegExp(`Hook Person|${email}`));
    expect(e.headers["webhook-signature"].split(" ")[0]).toBe(sign(next, e));
  }
  expect(new Set(events.map((e) => e.headers["webhook-id"])).size).toBe(events.length);
  expect(events.map((e) => JSON.parse(e.body)).find((b) => b.type === "application.hired").data).toEqual({ id: app.id, path: `/api/v1/hires/${app.id}` });

  // بعد الإيقاف لا يُسجل شيء، والحذف يزيل السجل
  await admin.goto(PAGE);
  await card(admin, `HR ${id}`).getByRole("button", { name: "إيقاف" }).click();
  await expect(card(admin, `HR ${id}`).getByText("متوقف", { exact: true })).toBeVisible();
  await sql(`update "Job" set status = 'PUBLISHED' where id = $1`, [jobId]);
  await sql(`update "Job" set status = 'CLOSED' where id = $1`, [jobId]);
  const [{ n }] = await sql(`select count(*)::int as n from "WebhookDelivery" d join "WebhookEndpoint" e on e.id = d."endpointId" where e.name = $1 and d."recordId" = $2`, [`HR ${id}`, jobId]);
  expect(n).toBe(2);
  await card(admin, `HR ${id}`).getByRole("button", { name: "حذف" }).click();
  await expect(card(admin, `HR ${id}`)).toHaveCount(0);
});

test("a failing system is retried, then stopped with a message to administrators", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = stamp();
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);

  // التحويل لا يُتبع
  await add(admin, `Moved ${id}`, `${RECEIVER}/302/${id}`, ["job.closed"]);
  await expect(admin.locator("[data-api-key]")).toBeVisible();
  await card(admin, `Moved ${id}`).getByRole("button", { name: "إرسال تجربة" }).click();
  await expect(card(admin, `Moved ${id}`).getByText("فشلت التجربة: رد النظام بالرمز 302")).toBeVisible();
  expect(await received(admin, "/200/redirected")).toHaveLength(0);
  // رد 101 ينهي الاتصال بلا رد عادي، فلا يتعلق الإرسال به
  await sql(`update "WebhookEndpoint" set url = $2 where name = $1`, [`Moved ${id}`, `${RECEIVER}/101/${id}`]);
  await card(admin, `Moved ${id}`).getByRole("button", { name: "إرسال تجربة" }).click();
  await expect(card(admin, `Moved ${id}`).getByText("تعذر الاتصال بالخادم").first()).toBeVisible();
  await card(admin, `Moved ${id}`).getByRole("button", { name: "حذف" }).click();
  await expect(card(admin, `Moved ${id}`)).toHaveCount(0);

  const name = `Down ${id}`;
  await add(admin, name, `${RECEIVER}/500/${id}`, ["job.published"]);
  await expect(admin.locator("[data-api-key]")).toBeVisible();
  const jobId = await createDraftJob(admin, id);
  await approveJob(admin);
  const row = async () => (await sql(`select d.id, d.status, d.attempts, d."httpStatus", d."nextAttemptAt" > now() as later from "WebhookDelivery" d join "WebhookEndpoint" e on e.id = d."endpointId" where e.name = $1 and d."recordId" = $2`, [name, jobId]))[0];
  await expect.poll(async () => (await row())?.httpStatus, { timeout: 30_000 }).toBe(500);
  expect(await row()).toMatchObject({ status: "PENDING", attempts: 1, later: true });
  // آخر محاولة
  await sql(`update "WebhookDelivery" set attempts = 6, "nextAttemptAt" = now() at time zone 'utc' where id = $1`, [(await row()).id]);
  await expect.poll(async () => (await row()).status, { timeout: 30_000 }).toBe("FAILED");
  await waitForMail(admin, ADMIN.email, new RegExp(`توقفت الإشعارات إلى «${name}»`));
  await admin.goto(PAGE);
  await expect(card(admin, name).getByText("أُوقف تلقائيًا")).toBeVisible();
  await expect(card(admin, name).locator('[data-delivery="FAILED"]')).toContainText("500");

  // بعد إصلاح النظام: تشغيل ثم إعادة ما فشل
  await sql(`update "WebhookEndpoint" set url = $2 where name = $1`, [name, `${RECEIVER}/200/${id}`]);
  await card(admin, name).getByRole("button", { name: "تشغيل" }).click();
  await expect(card(admin, name).getByText("يعمل", { exact: true })).toBeVisible();
  await card(admin, name).locator("summary", { hasText: "سجل الإرسال" }).click().catch(() => {});
  await card(admin, name).getByRole("button", { name: "إعادة كل ما فشل" }).click();
  await expect.poll(async () => (await row()).status, { timeout: 30_000 }).toBe("DELIVERED");
  await sql(`delete from "WebhookEndpoint" where name = $1`, [name]);
});

test("only the system admin manages webhooks", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const email = `hook-hr-${id}@example.com`;
  await createUser(admin, `HR ${id}`, email, "manager-pass-1", "HR_MANAGER");
  const hr = await newPage(browser);
  await login(hr, email, "manager-pass-1");
  await hr.goto(PAGE);
  await expect(hr).toHaveURL(/\/ar\/dashboard$/);
});
