import { expect, test, type Page } from "@playwright/test";
import { ADMIN, closeJob, approveJob, createDraftJob, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp, waitForMail } from "./helpers";

const company = (page: Page, name: string) => page.locator("details[data-company]", { hasText: name });

test("a group runs several companies and each team sees only its own", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const branch = `شركة الفرع ${id}`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);

  await admin.goto("/ar/dashboard/companies");
  const add = admin.locator("section", { has: admin.locator("h2", { hasText: "شركة جديدة" }) });
  await add.locator("input[name=nameAr]").fill(branch);
  await add.locator("input[name=nameEn]").fill(`Branch ${id}`);
  await add.locator("button[type=submit]").click();
  await expect(company(admin, branch)).toBeVisible();
  const branchId = (await company(admin, branch).getAttribute("data-company"))!;

  // موظفو الفرع، ونطاقهم من نموذج الإضافة
  const hire = async (who: string, role: string) => {
    await admin.goto("/ar/dashboard/users");
    await admin.fill("input[name=name]", `${who} ${id}`);
    await admin.fill("input[name=email]", mail(who));
    await admin.fill("input[name=password]", "staff-pass-1");
    await admin.locator("select[name=role]").first().selectOption(role);
    await admin.locator("select[name=companyId]").first().selectOption(branchId);
    await admin.click('button:has-text("إضافة")');
    await expect(admin.getByText(mail(who)).first()).toBeVisible();
    const page = await newPage(browser);
    await login(page, mail(who), "staff-pass-1");
    return page;
  };
  const rec = await hire("rec", "RECRUITER");
  const mgr = await hire("mgr", "HR_MANAGER");
  await createUser(admin, `Elsewhere ${id}`, mail("else"), "staff-pass-1", "INTERVIEWER");
  await sql(`update "User" set "companyId" = 'company_default' where email = $1`, [mail("else")]);

  // وظيفة ومتقدم في الشركة الأولى
  const main = await createPublishedJob(admin, `M${id}`);
  const candidate = await registerAndApply(browser, { slug: main.slug, name: `Sara ${id}`, email: mail("sara"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  const [mainApp] = await sql(`select id from "Application" where "jobId" = $1`, [main.jobId]);
  await registerAndApply(browser, { slug: main.slug, name: `Omar ${id}`, email: mail("omar"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  const [other] = await sql(`select "resumeId" from "Application" where "jobId" = $1 and id <> $2`, [main.jobId, mainApp.id]);

  // أخصائي الفرع لا يختار شركة ولا يرى موظفي غيره، ووظيفته تتبع شركته وتصل إلى مديرها
  await rec.goto("/ar/dashboard/jobs/new");
  await expect(rec.locator("select[name=companyId]")).toHaveCount(0);
  await expect(rec.locator("select[name=hiringManagerId] option", { hasText: `mgr ${id}` })).toHaveCount(1);
  await expect(rec.locator("select[name=hiringManagerId] option", { hasText: `Elsewhere ${id}` })).toHaveCount(0);
  const branchJob = await createDraftJob(rec, `B${id}`);
  expect(await sql(`select "companyId" from "Job" where id = $1`, [branchJob])).toEqual([{ companyId: branchId }]);
  await rec.click('button:has-text("إرسال للاعتماد")');
  await waitForMail(admin, mail("mgr"), /اعتماد/);
  await mgr.goto(`/ar/dashboard/jobs/${branchJob}`);
  const branchSlug = await approveJob(mgr);

  // صفحة الوظائف العامة: التصفية بالشركة، واسمها في الإعلان
  await candidate.goto(`/ar/careers?company=${branchId}`);
  await expect(candidate.getByText(`مهندس DevOps B${id}`)).toBeVisible();
  await expect(candidate.getByText(`مهندس DevOps M${id}`)).toHaveCount(0);
  await candidate.goto(`/ar/careers/${branchSlug}`);
  await expect(candidate.getByText(new RegExp(branch)).first()).toBeVisible();
  expect(await candidate.locator('script[type="application/ld+json"]').innerText()).toContain(branch);

  // المتقدمة نفسها تتقدم إلى الفرع بحسابها، والبريد باسم الفرع
  await candidate.goto(`/ar/careers/${branchSlug}/apply`);
  // سيرتها المحفوظة مختارة تلقائيًا
  await candidate.check('input[name^="q_"][value=yes]');
  await candidate.fill('input[type=number][name^="q_"]', "4");
  await candidate.check("input[name=consent]");
  await candidate.click('button:has-text("إرسال الطلب")');
  await candidate.waitForURL(/account\?applied=/);
  await expect(candidate.getByText(new RegExp(branch)).first()).toBeVisible();
  const received = await waitForMail(admin, mail("sara"), new RegExp(`B${id}`));
  const body = await (await admin.request.get(`${process.env.E2E_MAILPIT_URL || "http://localhost:8025"}/api/v1/message/${received.ID}`)).json();
  expect(body.HTML).toContain(branch);
  const [branchApp] = await sql(`select id from "Application" where "jobId" = $1`, [branchJob]);

  // القوائم
  await rec.goto("/ar/dashboard/jobs");
  await expect(rec.getByText(`مهندس DevOps B${id}`)).toBeVisible();
  await expect(rec.getByText(`مهندس DevOps M${id}`)).toHaveCount(0);
  await rec.goto(`/ar/dashboard/candidates?q=${encodeURIComponent(`Sara ${id}`)}`);
  await expect(rec.locator("tbody tr")).toHaveCount(1);
  const picker = rec.getByRole("combobox", { name: "الوظيفة", exact: true }).filter({ visible: true });
  await picker.fill(id);
  await expect(rec.getByRole("option", { name: new RegExp(`B${id}`) })).toBeVisible();
  await expect(rec.getByRole("option", { name: new RegExp(`M${id}`) })).toHaveCount(0);
  await rec.goto(`/ar/dashboard/applications/${branchApp.id}`);
  await expect(rec.getByText(`Sara ${id}`).first()).toBeVisible();
  // لا يعرف الفرع أنها تقدمت إلى شركة أخرى
  await expect(rec.getByText(`M${id}`)).toHaveCount(0);
  await expect(rec.locator("input[name=interviewerIds]").first()).toBeAttached();
  await expect(rec.getByText(`Elsewhere ${id}`)).toHaveCount(0);

  // الروابط المباشرة
  const denied = async (page: Page) => {
    for (const path of ["", "/edit", "/pipeline", "/shortlist"]) {
      await page.goto(`/ar/dashboard/jobs/${main.jobId}${path}`);
      await expect(page.getByText(`M${id}`)).toHaveCount(0);
    }
    await page.goto(`/ar/dashboard/applications/${mainApp.id}`);
    await page.waitForURL(/\/ar\/dashboard$/);
    expect((await page.request.get(`/api/resumes/${other.resumeId}`)).status()).toBe(404);
  };
  await denied(rec);
  await denied(mgr);
  for (const path of ["settings/approvals", "companies", "users"]) {
    await mgr.goto(`/ar/dashboard/${path}`);
    await mgr.waitForURL(/\/ar\/dashboard$/);
  }
  await mgr.goto("/ar/dashboard/reports?period=30&company=company_default");
  await expect(mgr.getByText(`B${id}`).first()).toBeVisible();
  await expect(mgr.getByText(`M${id}`)).toHaveCount(0);

  // نموذج عُدّل يدويًا ليشير إلى مرشح الشركة الأخرى
  await rec.goto(`/ar/dashboard/applications/${branchApp.id}`);
  const note = rec.locator("form", { has: rec.locator("textarea[name=body]") });
  await note.locator("textarea[name=body]").fill(`note ${id}`);
  await note.locator("input[name=applicationId]").evaluate((el, value) => ((el as HTMLInputElement).value = value), mainApp.id);
  await note.locator("button[type=submit]").click();
  await rec.waitForURL(/\/ar\/dashboard$/);
  expect(await sql(`select id from "Note" where body = $1`, [`note ${id}`])).toHaveLength(0);
  await rec.goto(`/ar/dashboard/candidates?q=${encodeURIComponent(`Sara ${id}`)}`);
  const box = rec.locator("input[name=ids]").first();
  await box.check();
  await rec.locator("select[name=operation]").selectOption("tag");
  await rec.fill("input[name=tag]", `leak-${id}`);
  // آخر خطوة قبل الإرسال، لأن React يعيد القيمة الأصلية عند كل رسم
  await box.evaluate((el, value) => ((el as HTMLInputElement).value = value), mainApp.id);
  await rec.locator("form", { has: box }).locator("button[type=submit]").first().click();
  await rec.waitForURL(/\/ar\/dashboard$/);
  expect(await sql(`select "applicationId" from "TagOnApplication" where "applicationId" = $1`, [mainApp.id])).toHaveLength(0);

  // وظيفة تلقت طلبات لا تنتقل إلى شركة أخرى، ومدير النظام يرى الشركتين
  await admin.goto(`/ar/dashboard/jobs/${branchJob}/edit`);
  await expect(admin.locator("input[name=titleAr]")).toHaveValue(`مهندس DevOps B${id}`);
  await expect(admin.locator("select[name=companyId]")).toHaveCount(0);

  // توسيع النطاق يسري فورًا
  await admin.goto(`/ar/dashboard/users?q=${encodeURIComponent(mail("rec"))}`);
  const row = admin.locator("tbody tr", { hasText: mail("rec") });
  await row.locator("select[name=companyId]").selectOption("");
  await row.locator('button:has-text("نقل")').click();
  await expect.poll(async () => (await sql(`select "companyId" from "User" where email = $1`, [mail("rec")]))[0].companyId).toBeNull();
  await rec.goto(`/ar/dashboard/applications/${mainApp.id}`);
  await expect(rec.getByText(`Sara ${id}`).first()).toBeVisible();

  // لا تُؤرشف شركة لها وظيفة منشورة
  const archive = async () => {
    await admin.goto("/ar/dashboard/companies");
    await company(admin, branch).locator("summary").click();
    await company(admin, branch).locator('button:has-text("أرشفة الشركة")').click();
  };
  await archive();
  await expect(company(admin, branch).getByText("أغلق وظائف الشركة")).toBeVisible();
  await admin.goto(`/ar/dashboard/jobs/${branchJob}`);
  await closeJob(admin, "ENOUGH_APPLICANTS");
  await expect(admin.locator('button:has-text("إعادة النشر")')).toBeVisible();
  await archive();
  await expect(company(admin, branch).getByText("مؤرشفة")).toBeVisible();
  await admin.goto(`/ar/dashboard/jobs/${branchJob}`);
  await expect(admin.getByText("شركة هذه الوظيفة مؤرشفة")).toBeVisible();
  await admin.goto("/ar/careers");
  await expect(admin.locator(`select[name=company] option[value="${branchId}"]`)).toHaveCount(0);
});
