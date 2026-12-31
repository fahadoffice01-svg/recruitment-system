import { expect, test } from "@playwright/test";
import { ADMIN, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp } from "./helpers";

test("a read-only role sees candidates and can change nothing, on screen and on the server", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);

  // مدير النظام ينشئ دور المدقق: الاطلاع وحده
  await admin.goto("/ar/dashboard/roles");
  const form = admin.locator("section", { has: admin.locator("h2", { hasText: "دور جديد" }) }).locator("form");
  await form.locator("input[name=nameAr]").fill(`مدقق ${id}`);
  await form.locator("input[name=nameEn]").fill(`Auditor ${id}`);
  await form.locator('input[value="candidates.manage"]').check();
  await expect(form.locator('input[value="candidates.view"]')).toBeDisabled();
  await form.locator('input[value="candidates.manage"]').uncheck();
  await form.locator('input[value="candidates.view"]').check();
  await form.locator("button[type=submit]").click();
  await expect(form.getByRole("status")).toBeVisible();
  const [role] = await sql(`select id, permissions from "CustomRole" where "nameEn" = $1`, [`Auditor ${id}`]);
  expect(role.permissions).toEqual(["candidates.view"]);
  await createUser(admin, `Auditor ${id}`, mail("auditor"), "staff-pass-1", "RECRUITER");

  const { jobId, slug } = await createPublishedJob(admin, id);
  await registerAndApply(browser, { slug, name: `Sara ${id}`, email: mail("sara"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  const [app] = await sql(`select id, "stageId", "resumeId" from "Application" where "jobId" = $1`, [jobId]);
  await admin.goto(`/ar/dashboard/applications/${app.id}`);
  await admin.fill("textarea[name=body]", `ملاحظة الفريق ${id}`);
  await admin.locator("form", { has: admin.locator("textarea[name=body]") }).locator("button[type=submit]").click();
  await expect(admin.getByText(`ملاحظة الفريق ${id}`).filter({ visible: true }).first()).toBeVisible();

  // نماذج فُتحت وهو أخصائي ثم صار مدققًا: لا يُقبل منها شيء
  const auditor = await newPage(browser);
  await login(auditor, mail("auditor"), "staff-pass-1");
  await auditor.goto(`/ar/dashboard/applications/${app.id}`);
  const noteForm = auditor.locator("form", { has: auditor.locator("textarea[name=body]") });
  await noteForm.locator("textarea").fill("لن تُحفظ");
  const board = await auditor.context().newPage();
  await board.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  await sql(`update "User" set role = 'INTERVIEWER', "customRoleId" = $2 where email = $1`, [mail("auditor"), role.id]);
  await noteForm.locator("button[type=submit]").click();
  await auditor.waitForURL(/\/dashboard$/);
  const select = board.locator(`li[data-card="${app.id}"] select`);
  await select.selectOption({ index: 1 });
  await board.waitForURL(/\/dashboard$/);
  expect(await sql(`select body from "Note" where "applicationId" = $1`, [app.id])).toEqual([{ body: `ملاحظة الفريق ${id}` }]);
  expect(await sql(`select "stageId" from "Application" where id = $1`, [app.id])).toEqual([{ stageId: app.stageId }]);

  // يرى القائمة واللوحة بلا اختيار ولا نقل ولا تصدير
  const nav = (href: string) => auditor.locator(`nav a[href="/ar/dashboard${href}"]`).filter({ visible: true });
  await expect(nav("/candidates")).toHaveCount(1);
  await expect(nav("/jobs")).toHaveCount(1);
  await expect(nav("/reports")).toHaveCount(0);
  await auditor.goto(`/ar/dashboard/candidates?job=${jobId}`);
  await expect(auditor.getByRole("link", { name: `Sara ${id}` })).toBeVisible();
  await expect(auditor.locator("input[type=checkbox], [data-export], a[href$='/talent-pool']").filter({ visible: true })).toHaveCount(0);
  expect((await auditor.request.get(`/api/exports/candidates?job=${jobId}`)).status()).toBeGreaterThanOrEqual(400);
  await auditor.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  const card = auditor.locator(`li[data-card="${app.id}"]`);
  await expect(card).toHaveAttribute("draggable", "false");
  await expect(card.locator("select")).toHaveCount(0);
  await auditor.goto(`/ar/dashboard/jobs/${jobId}`);
  await expect(auditor.locator("a[href$='/pipeline']").filter({ visible: true })).toHaveCount(1);
  await expect(auditor.locator("a[href$='/edit']").filter({ visible: true })).toHaveCount(0);

  // ملف المرشح كاملًا بلا أي نموذج، والسيرة تُنزّل
  await auditor.goto(`/ar/dashboard/applications/${app.id}`);
  const main = auditor.locator("main").filter({ visible: true });
  await expect(main.getByText(mail("sara"))).toBeVisible();
  await expect(main.getByText(`ملاحظة الفريق ${id}`)).toBeVisible();
  await expect(main.locator("form")).toHaveCount(0);
  expect((await auditor.request.get(`/api/resumes/${app.resumeId}`)).status()).toBe(200);
  for (const path of ["talent-pool", "suggestions", `jobs/${jobId}/shortlist`, "jobs/new"]) {
    await auditor.goto(`/ar/dashboard/${path}`);
    await auditor.waitForURL(/\/dashboard$/);
  }

  // مدقق شركة أخرى لا يرى شيئًا من هذا
  const [other] = await sql(`insert into "Company" (id, "nameAr", "nameEn", "updatedAt") values ($1, $1, $1, now()) returning id`, [`c-${id}`]);
  await sql(`update "User" set "companyId" = $2 where email = $1`, [mail("auditor"), other.id]);
  await auditor.goto(`/ar/dashboard/applications/${app.id}`);
  await auditor.waitForURL(/\/dashboard$/);
  expect((await auditor.request.get(`/api/resumes/${app.resumeId}`)).status()).toBeGreaterThanOrEqual(400);
  await sql(`update "User" set "companyId" = null where email = $1`, [mail("auditor")]);
  await sql(`delete from "Company" where id = $1`, [other.id]);
});
