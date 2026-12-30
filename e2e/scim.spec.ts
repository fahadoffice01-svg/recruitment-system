import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ADMIN, createUser, login, newPage, sql, stamp } from "./helpers";

async function createKey(admin: Page, name: string, scope: string, company?: string) {
  await admin.goto("/ar/dashboard/integrations");
  const form = admin.locator("form", { has: admin.locator("input[name=name]") });
  await form.locator("input[name=name]").fill(name);
  if (company) await form.locator("select[name=companyId]").selectOption(company);
  await form.locator(`input[value="${scope}"]`).check();
  await form.getByRole("button", { name: "إنشاء المفتاح" }).click();
  return admin.locator("[data-api-key]").innerText();
}

const client = (request: APIRequestContext, key: string) => async (method: string, path: string, data?: object) => {
  const res = await request.fetch(`/api/scim/v2/${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/scim+json" }, data: data && JSON.stringify(data) });
  const text = await res.text();
  return { status: res.status(), body: text ? JSON.parse(text) : null };
};
const op = (value: object, path?: string) => ({ schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "Replace", ...(path ? { path } : {}), value }] });
const byName = (email: string) => `Users?filter=${encodeURIComponent(`userName eq "${email}"`)}`;

test("the identity provider adds staff without access and disables people who leave", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Leaver ${id}`, mail("leaver"), "leaver-pass-1", "RECRUITER");
  const company = `c-${id}`;
  await sql(`insert into "Company" (id,"nameAr","nameEn","updatedAt") values ($1,$2,$2,now())`, [company, `شركة ${id}`]);
  await sql(`insert into "User" (id,email,name,role,"updatedAt") values ($1,$2,'Applicant','CANDIDATE',now())`, [`cand-${id}`, mail("cand")]);

  const scim = client(request, await createKey(admin, `IdP ${id}`, "staff.sync"));
  const reader = client(request, await createKey(admin, `Reader ${id}`, "jobs.read"));
  expect((await reader("GET", "Users")).status).toBe(403);
  expect((await client(request, `ats_${"x".repeat(43)}`)("GET", "Users")).status).toBe(401);
  expect((await scim("GET", "ServiceProviderConfig")).body.patch.supported).toBe(true);

  // جديد: بلا كلمة مرور ولا دور، ولو طلبت جهة الهوية دورًا
  expect((await scim("GET", byName(mail("new")))).body).toMatchObject({ totalResults: 0, Resources: [] });
  const added = await scim("POST", "Users", { userName: mail("new"), externalId: `x-${id}`, displayName: `New ${id}`, active: true, roles: [{ value: "ADMIN" }] });
  expect(added.status).toBe(201);
  const userId = added.body.id as string;
  expect(await sql(`select role, "customRoleId", "passwordHash", "isActive" from "User" where id=$1`, [userId])).toEqual([{ role: "INTERVIEWER", customRoleId: null, passwordHash: null, isActive: true }]);
  expect((await scim("POST", "Users", { userName: mail("new"), displayName: "Again" })).status).toBe(409);
  expect((await scim("GET", `Users?filter=${encodeURIComponent(`externalId eq "x-${id}"`)}`)).body.Resources[0].id).toBe(userId);
  await admin.goto(`/ar/dashboard/users?q=new-${id}`);
  await expect(admin.getByText("تديره جهة الهوية").filter({ visible: true })).toBeVisible();

  // المتقدم لا يظهر ولا يُمس
  expect((await scim("GET", byName(mail("cand")))).body.totalResults).toBe(0);
  expect((await scim("POST", "Users", { userName: mail("cand"), displayName: "Taken" })).status).toBe(409);
  expect((await scim("PATCH", `Users/cand-${id}`, op({ active: false }))).status).toBe(404);

  // موظف موجود: يحتفظ بدوره، ومغادرته تنهي جلسته المفتوحة
  const leaver = await newPage(browser);
  await login(leaver, mail("leaver"), "leaver-pass-1");
  const found = (await scim("GET", byName(mail("leaver").toUpperCase()))).body.Resources[0];
  expect(found.active).toBe(true);
  await scim("PATCH", `Users/${found.id}`, op({ externalId: `y-${id}` }));
  expect(await sql(`select role from "User" where id=$1`, [found.id])).toEqual([{ role: "RECRUITER" }]);
  const off = await scim("PATCH", `Users/${found.id}`, { Operations: [{ op: "Replace", path: "active", value: "False" }] });
  expect(off).toMatchObject({ status: 200, body: { active: false } });
  await leaver.goto("/ar/dashboard");
  await expect(leaver).toHaveURL(/\/login/);

  // حُذف ثم عاد: حساب جديد لا يرث شيئًا
  expect((await scim("DELETE", `Users/${found.id}`)).status).toBe(204);
  expect((await scim("GET", `Users/${found.id}`)).status).toBe(404);
  const back = await scim("POST", "Users", { userName: mail("leaver"), displayName: `Leaver ${id}` });
  expect(back).toMatchObject({ status: 201, body: { active: true } });
  expect(back.body.id).not.toBe(found.id);
  expect(await sql(`select role, "passwordHash" from "User" where id=$1`, [back.body.id])).toEqual([{ role: "INTERVIEWER", passwordHash: null }]);
  expect(await sql(`select email, "isActive", role from "User" where id=$1`, [found.id])).toEqual([{ email: `removed-${found.id}@deleted.invalid`, isActive: false, role: "RECRUITER" }]);
  // بريد محجوز في طلب التعطيل نفسه لا يمنع التعطيل
  expect(await scim("PUT", `Users/${back.body.id}`, { userName: mail("new"), displayName: "Leaver", active: false })).toMatchObject({ status: 200, body: { userName: mail("leaver"), active: false } });

  // مدير النظام: لا بريد ولا تعطيل لحساب الطوارئ
  const boss = (await scim("GET", byName(ADMIN.email))).body.Resources[0];
  expect((await scim("PATCH", `Users/${boss.id}`, op({ active: false }))).status).toBe(400);
  expect((await scim("DELETE", `Users/${boss.id}`)).status).toBe(400);
  expect((await scim("PATCH", `Users/${boss.id}`, op({ userName: mail("boss") }))).status).toBe(400);
  expect(await sql(`select email, "isActive", "provisionedAt" from "User" where id=$1`, [boss.id])).toEqual([{ email: ADMIN.email, isActive: true, provisionedAt: null }]);

  // مفتاح شركة لا يرى موظفي غيرها، ومن يضيفه يكون ضمنها
  const scoped = client(request, await createKey(admin, `Branch ${id}`, "staff.sync", company));
  expect((await scoped("GET", `Users/${userId}`)).status).toBe(404);
  expect((await scoped("POST", "Users", { userName: mail("leaver"), displayName: "Steal" })).status).toBe(409);
  const local = await scoped("POST", "Users", { userName: mail("local"), displayName: `Local ${id}` });
  expect(await sql(`select "companyId" from "User" where id=$1`, [local.body.id])).toEqual([{ companyId: company }]);
  expect((await scoped("GET", "Users")).body.totalResults).toBe(1);

  expect((await sql(`select action from "ActivityLog" where "entityId"=$1 and action like 'user.%' order by "createdAt", id`, [found.id])).map((r) => r.action)).toEqual(expect.arrayContaining(["user.sync_started", "user.deactivated", "user.deprovisioned", "user.updated"]));
  await sql(`update "Company" set "archivedAt"=now() where id=$1`, [company]);
});
