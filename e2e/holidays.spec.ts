import { expect, test } from "@playwright/test";
import { ADMIN, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp } from "./helpers";

test("public holidays: no interview times, no delay counted, and a warning when booking by hand", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId, slug } = await createPublishedJob(admin, id);
  const candidate = await registerAndApply(browser, { slug, name: `Holiday ${id}`, email: mail("c"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" });
  await createUser(admin, `Hr ${id}`, mail("hr"), "staff-pass-1", "HR_MANAGER");
  // شركة مستقلة، فلا تمس الإجازة بقية الاختبارات. ومؤرشفة، فلا تظهر في شاشاتها
  await sql(`insert into "Company" (id, "nameAr", "nameEn", "updatedAt", "archivedAt") values ($1, $1, $1, now(), now())`, [`hol${id}`]);
  await sql(`update "Job" set "companyId" = $2 where id = $1`, [jobId, `hol${id}`]);
  await sql(`update "User" set "companyId" = $2 where email = $1`, [mail("hr"), `hol${id}`]);
  const [app] = await sql(`update "Application" set "stageEnteredAt" = now() - interval '10 days' where "jobId" = $1 returning id`, [jobId]);
  const hr = await newPage(browser);
  await login(hr, mail("hr"), "staff-pass-1");
  const stuck = `/ar/dashboard/candidates?queue=stuck&job=${jobId}`;
  const row = hr.locator("main tr", { hasText: `Holiday ${id}` }).filter({ visible: true });
  await hr.goto(stuck);
  await expect(row).toContainText("في المرحلة منذ");

  // إجازة تشمل الأيام الماضية والقادمة
  await hr.goto("/ar/dashboard/availability");
  const form = hr.locator("form[data-holiday-form]");
  await form.locator("input[name=nameAr]").fill(`إجازة ${id}`);
  await form.locator("input[name=nameEn]").fill(`Holiday ${id}`);
  await form.locator("input[name=startsOn]").fill(day(9));
  await form.locator("input[name=endsOn]").fill(day(-12));
  await form.locator("button").click();
  await expect(form.getByRole("alert")).toContainText("31 يومًا");
  await form.locator("input[name=startsOn]").fill(day(-12));
  await form.locator("input[name=endsOn]").fill(day(9));
  await form.locator("button").click();
  const item = hr.locator("li[data-holiday]", { hasText: `إجازة ${id}` });
  await expect(item).toBeVisible();

  await hr.goto(stuck);
  await expect(hr.getByText("لا نتائج").or(hr.getByText(/^0 نتيجة/)).filter({ visible: true }).first()).toBeVisible();
  await expect(row).toHaveCount(0);

  // دعوة لأسبوع: كل مواعيدها بعد الإجازة
  await hr.goto(`/ar/dashboard/applications/${app.id}`);
  const invite = hr.locator("form[data-invite-form]");
  await hr.locator("details", { has: invite }).locator("summary").click();
  await invite.locator("input[name=inviteUrl]").fill("https://meet.example.com/room");
  await invite.locator("select[name=inviteRange]").selectOption("7");
  await invite.getByLabel(new RegExp(`Hr ${id}`)).check();
  await invite.locator("button").click();
  await expect(hr.locator('[data-invite="OPEN"]')).toContainText("متاح");
  await candidate.goto("/ar/account");
  const times = await candidate.locator("form[data-slots=book] input[type=radio]").evaluateAll((all) => all.map((x) => (x as HTMLInputElement).value));
  expect(times.length).toBeGreaterThan(0);
  for (const time of times) expect(time.slice(0, 10) > day(9), time).toBe(true);

  // الجدولة اليدوية تنبّه، ولا تمنع من أقرّ
  await hr.goto(`/ar/dashboard/applications/${app.id}`);
  const manual = hr.locator("form", { has: hr.locator("input[name=scheduledAt]:not([value])") }).last();
  await manual.locator("input[name=scheduledAt]").fill(`${day(5)}T10:00`);
  await manual.locator("input[name=location]").fill("المكتب");
  await manual.getByLabel(new RegExp(`Hr ${id}`)).check();
  await manual.locator('button:has-text("جدولة")').click();
  await expect(manual.locator("[data-conflict]")).toContainText(`إجازة ${id}`);
  await manual.locator("input[name=allowConflict]").check();
  await manual.locator('button:has-text("جدولة")').click();
  await expect(manual.locator("[role=status]")).toBeVisible();
  await hr.goto("/ar/dashboard/availability");
  await expect(item).toContainText("مقابلة واحدة محجوزة خلالها");

  // إجازة المجموعة تظهر لمدير الشركة ولا يحذفها، وإجازة شركته لا تظهر في المجموعة
  await sql(`insert into "Holiday" (id, "nameAr", "nameEn", "startsOn", "endsOn") values ($1, $1, $1, '2099-01-01', '2099-01-01')`, [`grp${id}`]);
  await hr.reload();
  const group = hr.locator("li[data-holiday]", { hasText: `grp${id}` });
  await expect(group).toContainText("من المجموعة");
  await expect(group.locator("button")).toHaveCount(0);
  await admin.goto("/ar/dashboard/availability");
  await expect(admin.locator("li[data-holiday]", { hasText: `إجازة ${id}` })).toHaveCount(0);
  await admin.locator("li[data-holiday]", { hasText: `grp${id}` }).locator("button").click();
  await expect(admin.locator("li[data-holiday]", { hasText: `grp${id}` })).toHaveCount(0);
  await item.locator("button").click();
  await expect(item).toHaveCount(0);
});
