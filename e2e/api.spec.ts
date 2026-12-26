import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ADMIN, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp } from "./helpers";

const PAGE = "/ar/dashboard/integrations";

async function createKey(admin: Page, name: string, scopes: string[]) {
  await admin.goto(PAGE);
  const form = admin.locator("form", { has: admin.locator("input[name=name]") });
  await form.locator("input[name=name]").fill(name);
  for (const s of scopes) await form.locator(`input[value="${s}"]`).check();
  if (scopes.includes("hires.salary")) await expect(form.locator('input[value="hires.read"]')).toBeChecked();
  await form.getByRole("button", { name: "إنشاء المفتاح" }).click();
  await expect(admin.getByText("لن يظهر مرة أخرى")).toBeVisible();
  const key = await admin.locator("[data-api-key]").innerText();
  await admin.reload();
  await expect(admin.locator("h2", { hasText: name })).toBeVisible();
  expect(await admin.content()).not.toContain(key);
  return key;
}

const get = (request: APIRequestContext, path: string, key?: string) => request.get(`/api/v1/${path}`, { headers: key ? { authorization: `Bearer ${key}` } : {} });

/** القوائم تتأخر نصف دقيقة عن آخر تغيير، فنقدّم وقت السجل بدل الانتظار */
const settle = (id: string) => sql(`update "Application" set "updatedAt" = "updatedAt" - interval '1 minute' where id = $1`, [id]);

test("API keys open exactly what they were given and leave a trace", async ({ browser, request }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const start = new Date(Date.now() - 5 * 60_000).toISOString();
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId, slug } = await createPublishedJob(admin, id);
  await sql(`update "Job" set "salaryMin" = 7777, "salaryMax" = 8888, "showSalary" = false where id = $1`, [jobId]);
  const apply = (n: number) => registerAndApply(browser, { slug, name: `Api Person${n} ${id}`, email: `api${n}-${id}@example.com`, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" });
  await apply(1);
  const leaving = await apply(2);
  const [hired, other] = (await sql(`select a.id from "Application" a join "CandidateProfile" p on p.id = a."profileId" join "User" u on u.id = p."userId" where a."jobId" = $1 order by u.email`, [jobId])).map((r) => r.id as string);
  await sql(`insert into "Offer" (id, "applicationId", salary, "startDate", status, "updatedAt") values ($1, $1, 12345, '2027-02-01', 'ACCEPTED', now())`, [hired]);
  await sql(`update "Application" set status = 'HIRED' where id = $1`, [hired]);
  await settle(hired);
  await settle(other);

  const stats = await createKey(admin, `Stats ${id}`, ["jobs.read", "applications.read"]);
  const hr = await createKey(admin, `HR ${id}`, ["hires.read"]);
  const payroll = await createKey(admin, `Payroll ${id}`, ["hires.salary"]);

  // بلا مفتاح، أو بجلسة مدير النظام وحدها
  expect((await get(request, "jobs")).status()).toBe(401);
  expect((await get(admin.request, "hires")).status()).toBe(401);
  expect((await get(request, "jobs", `${stats.slice(0, -1)}${stats.endsWith("A") ? "B" : "A"}`)).status()).toBe(401);

  const job = await (await get(request, `jobs/${jobId}`, stats)).json();
  expect(job.data).toMatchObject({ id: jobId, status: "PUBLISHED", salary: null });
  expect(JSON.stringify(job)).not.toContain("7777");

  // الطلبات بلا أي بيانات شخصية، والمعيّنون مغلقون على هذا المفتاح
  const list = await get(request, `applications?limit=100&updated_since=${start}`, stats);
  const body = await list.text();
  expect(body).toContain(other);
  for (const secret of ["Api Person", "@example.com"]) expect(body).not.toContain(secret);
  expect((await get(request, "hires", stats)).status()).toBe(403);
  expect((await get(request, "applications?status=HIRED", stats)).status()).toBe(400);
  expect((await get(request, "users", stats)).status()).toBe(404);

  // المعيّن وحده، والراتب بصلاحيته
  const person = (await (await get(request, `hires/${hired}`, hr)).json()).data;
  expect(person).toMatchObject({ name: `Api Person1 ${id}`, email: `api1-${id}@example.com`, start_date: "2027-02-01" });
  expect(person).not.toHaveProperty("salary");
  expect((await (await get(request, `hires/${hired}`, payroll)).json()).data.salary).toEqual({ amount: 12345, currency: "SAR" });
  expect((await get(request, `hires/${other}`, hr)).status()).toBe(404);
  expect(await (await get(request, `hires?updated_since=${start}&limit=100`, hr)).text()).not.toContain(other);
  expect((await get(request, "jobs", hr)).status()).toBe(403);

  // صفحة بعد صفحة دون تكرار أو نقص
  const seen: string[] = [];
  let cursor = "";
  for (let more = true; more; ) {
    const page = await (await get(request, `applications?limit=1&${cursor ? `cursor=${cursor}` : `updated_since=${start}`}`, stats)).json();
    seen.push(...page.data.map((a: { id: string }) => a.id));
    cursor = page.next_cursor;
    more = page.has_more;
  }
  expect(new Set(seen).size).toBe(seen.length);
  expect(seen).toEqual(expect.arrayContaining([hired, other]));
  // المؤشر الأخير يلتقط ما تغير بعده وحده، ويتقدم ولو لم يتغير شيء
  await sql(`update "Application" set "updatedAt" = (now() at time zone 'UTC') where id = $1`, [other]);
  const next = async () => (await get(request, `applications?limit=100&cursor=${cursor}`, stats)).json();
  expect((await next()).data.map((a: { id: string }) => a.id)).not.toContain(other);
  await expect.poll(async () => (await next()).data.map((a: { id: string }) => a.id), { timeout: 60_000 }).toContain(other);
  const quiet = await (await get(request, `deletions?updated_since=${start}&limit=100`, stats)).json();
  expect(new Date(Buffer.from(quiet.next_cursor, "base64url").toString().split("|")[0]).getTime()).toBeGreaterThan(Date.now() - 120_000);

  // مدخلات غير صالحة: رد مفهوم وأثر في السجل
  expect((await get(request, "jobs/%00", stats)).status()).toBe(404);
  expect((await get(request, "jobs?updated_since=0000-01-01T00:00:00Z", stats)).status()).toBe(400);

  // حذف الحساب يصل إلى النظام المتصل بالمعرّف وحده
  await leaving.goto("/ar/account/profile");
  await leaving.fill("input[name=confirm]", `api2-${id}@example.com`);
  await leaving.locator("form", { has: leaving.locator("input[name=confirm]") }).locator("button[type=submit]").click();
  await expect(leaving).toHaveURL(/\/ar$/);
  expect((await get(request, `applications/${other}`, stats)).status()).toBe(404);
  await sql(`update "DeletedApplication" set "deletedAt" = "deletedAt" - interval '1 minute' where id = $1`, [other]);
  const gone = await (await get(request, `deletions?updated_since=${start}&limit=100`, hr)).json();
  expect(gone.data.find((d: { application_id: string }) => d.application_id === other)).toEqual({ application_id: other, deleted_at: expect.any(String) });
  expect((await get(request, "deletions?updated_since=2020-01-01T00:00:00Z", hr)).status()).toBe(410);

  // مفتاح شركة أخرى لا يرى شيئًا من هذه
  await sql(`insert into "Company" (id, "nameAr", "nameEn", "archivedAt", "updatedAt") values ($1, 'أخرى', 'Other', now(), now())`, [`api-${id}`]);
  await sql(`update "ApiKey" set "companyId" = $1 where name = $2`, [`api-${id}`, `Payroll ${id}`]);
  expect((await get(request, `hires/${hired}`, payroll)).status()).toBe(404);
  expect((await (await get(request, `hires?updated_since=${start}`, payroll)).json()).data).toEqual([]);
  expect((await (await get(request, `deletions?updated_since=${start}`, payroll)).json()).data).toEqual([]);

  // السجل ثم الإيقاف، ومفتاح منتهٍ
  await admin.goto(PAGE);
  const card = admin.locator("section[data-key]", { hasText: `HR ${id}` });
  await card.getByText("آخر الطلبات").click();
  await expect(card.locator("tr", { hasText: `hires/${hired}` })).toContainText("200");
  await card.getByRole("button", { name: "إيقاف" }).click();
  await expect(card.getByText("موقوف")).toBeVisible();
  expect((await get(request, `hires/${hired}`, hr)).status()).toBe(401);
  // تجاوز الحد يُرفض، ويُسجل مرة واحدة
  const burst = await Promise.all(Array.from({ length: 130 }, () => get(request, "jobs/none", payroll)));
  expect(burst.map((r) => r.status())).toContain(403);
  expect(burst.filter((r) => r.status() === 429).length).toBeGreaterThan(5);
  const [{ count }] = await sql(`select count(*)::int as count from "ApiAccess" a join "ApiKey" k on k.id = a."keyId" where k.name = $1 and a.status = 429`, [`Payroll ${id}`]);
  expect(count).toBe(1);
  await sql(`update "ApiKey" set "expiresAt" = now() - interval '1 day' where name = $1`, [`Stats ${id}`]);
  expect((await get(request, "jobs", stats)).status()).toBe(401);
});

test("only the system admin manages keys", async ({ browser }) => {
  const id = stamp();
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const email = `api-hr-${id}@example.com`;
  await createUser(admin, `HR ${id}`, email, "manager-pass-1", "HR_MANAGER");
  const hr = await newPage(browser);
  await login(hr, email, "manager-pass-1");
  await expect(hr.locator('nav a[href="/ar/dashboard/integrations"]')).toHaveCount(0);
  await hr.goto(PAGE);
  await expect(hr).toHaveURL(/\/ar\/dashboard$/);
});
