import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createDraftJob, createPublishedJob, login, newPage, registerAndApply, sql, stamp, waitForMail } from "./helpers";

const ROLES = "/ar/dashboard/roles";
const nav = (page: Page, href: string) => page.locator(`nav a[href="/ar/dashboard${href}"]`).filter({ visible: true });

test("company roles grant exactly their permissions, on screen and on the server", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);

  const createRole = async (name: string, permissions: string[]) => {
    await admin.goto(ROLES);
    const form = admin.locator("section", { has: admin.locator("h2", { hasText: "دور جديد" }) }).locator("form");
    await form.locator("input[name=nameAr]").fill(`${name} ${id}`);
    await form.locator("input[name=nameEn]").fill(`${name} EN ${id}`);
    for (const p of permissions) await form.locator(`input[value="${p}"]`).check();
    if (permissions.includes("offers.manage")) await expect(form.locator('input[value="candidates.manage"]')).toBeChecked();
    await form.locator("button[type=submit]").click();
    await expect(form.getByRole("status")).toBeVisible();
    const role = admin.locator("details[data-role]", { hasText: `${name} ${id}` });
    return (await role.getAttribute("data-role"))!;
  };
  const hire = async (who: string, roleId: string) => {
    await admin.goto("/ar/dashboard/users");
    await admin.fill("input[name=name]", `${who} ${id}`);
    await admin.fill("input[name=email]", mail(who));
    await admin.fill("input[name=password]", "staff-pass-1");
    await admin.locator("select[name=role]").first().selectOption(roleId);
    await admin.click('button:has-text("إضافة")');
    await expect(admin.getByText(mail(who)).first()).toBeVisible();
    const page = await newPage(browser);
    await login(page, mail(who), "staff-pass-1");
    return page;
  };

  const publisherRole = await createRole("ناشر", ["jobs.approve"]);
  const analystRole = await createRole("محلل", ["reports.view", "settings.manage"]);
  const offersRole = await createRole("منسق عروض", ["offers.manage"]);
  expect(await sql(`select permissions from "CustomRole" where id = $1`, [offersRole])).toEqual([{ permissions: ["candidates.view", "candidates.manage", "offers.manage"] }]);
  const publisher = await hire("publisher", publisherRole);
  const analyst = await hire("analyst", analystRole);
  const offers = await hire("offers", offersRole);
  await expect(publisher.getByText(`ناشر ${id}`)).toBeVisible();

  // الناشر يصله طلب الاعتماد وينشر، ولا يعدّل الوظيفة ولا يرى المرشحين
  await sql(`update "User" set role = 'RECRUITER', "customRoleId" = null where email = $1`, [mail("offers")]);
  const draft = await createDraftJob(offers, `P${id}`);
  await offers.click('button:has-text("إرسال للاعتماد")');
  await waitForMail(admin, mail("publisher"), /اعتماد/);
  await sql(`update "User" set role = 'INTERVIEWER', "customRoleId" = $2 where email = $1`, [mail("offers"), offersRole]);
  await expect(nav(publisher, "/jobs")).toHaveCount(1);
  for (const href of ["/candidates", "/reports", "/departments", "/users", "/roles"]) await expect(nav(publisher, href)).toHaveCount(0);
  await publisher.goto(`/ar/dashboard/jobs/${draft}/edit`);
  await publisher.waitForURL(/\/dashboard$/);
  await publisher.goto(`/ar/dashboard/jobs/${draft}/pipeline`);
  await publisher.waitForURL(/\/dashboard$/);
  await publisher.goto(`/ar/dashboard/jobs/${draft}`);
  await expect(publisher.locator(`a[href$="/${draft}/edit"], a[href$="/${draft}/pipeline"]`)).toHaveCount(0);
  await publisher.click('button:has-text("اعتماد ونشر")');
  await expect(publisher.getByText("عرض صفحة الوظيفة العامة")).toBeVisible();

  // المحلل يرى الأعداد والإعدادات دون أسماء المتقدمين
  const job = await createPublishedJob(admin, `R${id}`);
  await registerAndApply(browser, { slug: job.slug, name: `Sara ${id}`, email: mail("sara"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  const [app] = await sql(`select id from "Application" where "jobId" = $1`, [job.jobId]);
  await analyst.goto("/ar/dashboard/reports?period=30&jobs=all");
  const row = analyst.locator("tr", { hasText: `R${id}` });
  await expect(row).toBeVisible();
  await expect(row.locator("a")).toHaveCount(0);
  await expect(nav(analyst, "/departments")).toHaveCount(1);
  await analyst.goto(`/ar/dashboard/applications/${app.id}`);
  await analyst.waitForURL(/\/dashboard$/);
  const [resume] = await sql(`select "resumeId" from "Application" where id = $1`, [app.id]);
  expect((await analyst.request.get(`/api/resumes/${resume.resumeId}`)).status()).toBeGreaterThanOrEqual(403);

  // منسق العروض يجهّز العرض ولا يعتمده، ولا ينشئ وظيفة
  await offers.goto("/ar/dashboard/jobs/new");
  await offers.waitForURL(/\/dashboard$/);
  await offers.goto(`/ar/dashboard/applications/${app.id}`);
  await offers.fill("input[name=salary]", "9000");
  const save = offers.locator("form", { has: offers.locator("input[name=salary]") }).locator("button[type=submit]");
  await save.click();
  await expect.poll(async () => (await sql(`select salary from "Offer" where "applicationId" = $1`, [app.id]))[0]?.salary).toBe(9000);
  await expect(offers.getByText("العرض بانتظار من يعتمد العروض.").first()).toBeVisible();
  await expect(offers.locator('button:has-text("اعتماد العرض")')).toHaveCount(0);

  // سحب صلاحية العروض يسري فورًا: النموذج المفتوح لا يُقبل، والراتب يختفي
  await offers.fill("input[name=salary]", "12000");
  await admin.goto(ROLES);
  const card = admin.locator(`details[data-role="${offersRole}"]`);
  await card.locator("> summary").click();
  await expect(card.locator('input[value="candidates.manage"]')).toBeDisabled();
  await card.locator('input[value="offers.manage"]').uncheck();
  await card.locator('input[value="candidates.manage"]').check();
  await card.locator('button:has-text("حفظ الدور")').click();
  await expect(card.getByRole("status")).toBeVisible();
  await save.click();
  await offers.waitForURL(/\/dashboard$/);
  expect(await sql(`select salary from "Offer" where "applicationId" = $1`, [app.id])).toEqual([{ salary: 9000 }]);
  await offers.goto(`/ar/dashboard/applications/${app.id}`);
  await expect(offers.getByRole("heading", { level: 1, name: `Sara ${id}` })).toBeVisible();
  await expect(offers.locator("input[name=salary]").filter({ visible: true })).toHaveCount(0);
  await expect(offers.getByText(/9[,٬]?000/).filter({ visible: true })).toHaveCount(0);

  // من يعدّل الوظائف فقط لا يعيّن نفسه مديرًا مباشرًا لوظيفة منشورة، فيرى مرشحيها وعروضها
  const editor = await hire("editor", await createRole("محرر وظائف", ["jobs.edit"]));
  const [me] = await sql(`select id from "User" where email = $1`, [mail("editor")]);
  await editor.goto(`/ar/dashboard/jobs/${job.jobId}/edit`);
  await editor.locator("select[name=hiringManagerId]").selectOption(me.id);
  await editor.click('button:has-text("حفظ")');
  await expect(editor.getByText(/لا تعيّن نفسك/)).toBeVisible();
  expect(await sql(`select "hiringManagerId" from "Job" where id = $1`, [job.jobId])).toEqual([{ hiringManagerId: null }]);

  // دور يحمله موظف لا يُحذف، ثم يُحذف بعد نقله
  await expect(card.locator('button:has-text("حذف الدور")')).toHaveCount(0);
  await admin.goto(`/ar/dashboard/users?q=${encodeURIComponent(mail("offers"))}`);
  const user = admin.locator("tr", { hasText: mail("offers") });
  await user.locator("select[name=role]").selectOption("RECRUITER");
  await user.locator('button:has-text("حفظ")').click();
  await expect.poll(async () => sql(`select role, "customRoleId" from "User" where email = $1`, [mail("offers")])).toEqual([{ role: "RECRUITER", customRoleId: null }]);
  const stale = await admin.context().newPage();
  await stale.goto(`/ar/dashboard/users?q=${encodeURIComponent(mail("offers"))}`);
  await admin.goto(ROLES);
  await card.locator("> summary").click();
  await card.locator('button:has-text("حذف الدور")').click();
  await expect(card).toHaveCount(0);
  // صفحة مفتوحة قبل الحذف ما زالت تعرض الدور
  const old = stale.locator("tr", { hasText: mail("offers") });
  await old.locator("select[name=role]").selectOption(offersRole);
  await old.locator('button:has-text("حفظ")').click();
  await expect(old.getByRole("alert")).toContainText("حُذف هذا الدور");
});
