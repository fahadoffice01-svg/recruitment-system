import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createUser, login, newPage, sql, stamp, waitForMail } from "./helpers";

const LIST = "/ar/dashboard/requisitions";
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const status = async (jobId: string) => (await sql(`select status from "Job" where id = $1`, [jobId]))[0].status;

async function fillRequest(page: Page, title: string, department: string) {
  await page.goto(`${LIST}/new`);
  await page.fill("input[name=titleAr]", `محلل ${title}`);
  await page.fill("input[name=titleEn]", `Analyst ${title}`);
  await page.selectOption("select[name=departmentId]", { label: department });
  await page.fill("input[name=location]", "الرياض");
  await page.fill("input[name=openings]", "2");
  await page.selectOption("select[name=reason]", "REPLACEMENT");
  await page.fill("input[name=neededBy]", day(60));
  await page.fill("input[name=salaryMax]", "15000");
  await page.fill("textarea[name=justification]", "حجم العمل تضاعف هذا العام.");
}

async function send(page: Page) {
  // الصفحة السابقة تبقى مخفية في DOM
  await page.locator('button[type=submit]:has-text("إرسال للاعتماد")').filter({ visible: true }).click();
  await page.waitForURL(/requisitions\/(?!new)[a-z0-9]+$/);
  return page.url().split("/").pop()!;
}

async function decide(page: Page, title: string, button: string, comment = "") {
  await page.goto("/ar/dashboard/approvals");
  const card = page.locator("[data-approval-card=REQUISITION]", { hasText: title }).filter({ visible: true });
  await expect(card).toContainText("حجم العمل تضاعف");
  await expect(card).toContainText("بديل لموظف");
  if (comment) await card.locator("textarea").fill(comment);
  await card.locator(`button:has-text("${button}")`).click();
  await expect(card).toHaveCount(0);
}

async function writePosting(page: Page, jobId: string, salaryMax?: string) {
  await page.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await page.fill("textarea[name=descriptionAr]", "تحليل متطلبات العمل وتوثيقها مع فرق التقنية.");
  await page.fill("textarea[name=descriptionEn]", "Analyse and document business requirements with technical teams.");
  if (salaryMax) await page.fill("input[name=salaryMax]", salaryMax);
  await page.click('button:has-text("حفظ")');
  await page.waitForURL(new RegExp(`/jobs/${jobId}$`));
}

test("a hiring request is approved once, becomes a recruiter's draft and is published without a second approval", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  // شركة خاصة بالاختبار حتى لا يُسند الطلب إلى أخصائي من اختبار آخر
  const company = `co${id}`;
  const department = `قسم ${id}`;
  await sql(`insert into "Company" (id, "nameAr", "nameEn", "updatedAt") values ($1, $2, $3, now())`, [company, `شركة ${id}`, `Company ${id}`]);
  await sql(`insert into "Department" (id, "nameAr", "nameEn", "companyId") values ($1, $2, $3, $4)`, [`de${id}`, department, `Dept ${id}`, company]);
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);
  const open = async (who: string, role: string) => {
    await createUser(admin, `${who} ${id}`, mail(who), "staff-pass-1", role);
    await sql(`update "User" set "companyId" = $1 where email = $2`, [company, mail(who)]);
    const page = await newPage(browser);
    await login(page, mail(who), "staff-pass-1");
    return page;
  };
  const lead = await open("lead", "INTERVIEWER");
  const mgr = await open("mgr", "HR_MANAGER");
  const rec = await open("rec", "RECRUITER");
  // آخر من عمل على القسم يستلم وظيفته التالية، ولو كان لغيره وظائف أقل
  await sql(
    `insert into "Job" (id, slug, "titleAr", "titleEn", "descriptionAr", "descriptionEn", location, status, "companyId", "departmentId", "recruiterId", "updatedAt")
     select $1, $1, 'سابقة', 'Earlier', '-', '-', '-', 'CLOSED', $2, $3, id, now() from "User" where email = $4`,
    [`old${id}`, company, `de${id}`, mail("rec")],
  );
  const other = await open("other", "INTERVIEWER");

  // المدير المباشر يقدّم الطلب ولا ينشئ الوظائف
  await fillRequest(lead, id, department);
  await lead.fill("input[name=salaryMin]", "20000");
  await lead.click('button[type=submit]:has-text("إرسال للاعتماد")');
  await expect(lead.locator("form [role=alert]")).toContainText("الحد الأدنى للراتب");
  await lead.fill("input[name=salaryMin]", "");
  const jobId = await send(lead);
  await waitForMail(admin, mail("mgr"), /طلب احتياج ينتظر اعتمادك/);

  // قبل الاعتماد ليس وظيفة، ولا يراه موظف آخر
  await rec.goto("/ar/dashboard/jobs");
  await expect(rec.getByText(`محلل ${id}`)).toHaveCount(0);
  for (const path of ["", "/edit", "/pipeline"]) {
    await rec.goto(`/ar/dashboard/jobs/${jobId}${path}`);
    await expect(rec.getByRole("heading", { level: 1, name: `محلل ${id}` })).toHaveCount(0);
  }
  await other.goto(LIST);
  await expect(other.locator(`[data-requisition="${jobId}"]`)).toHaveCount(0);
  await other.goto(`${LIST}/${jobId}`);
  await expect(other.getByRole("heading", { level: 1, name: `محلل ${id}` })).toHaveCount(0);

  // يُعاد بسبب، فيعدّله صاحبه ويرسله
  await decide(mgr, id, "رفض وإعادة", "خفّض الراتب");
  await waitForMail(admin, mail("lead"), /لم يُعتمد الطلب/);
  await lead.goto(`${LIST}/${jobId}`);
  await expect(lead.getByText("خفّض الراتب")).toBeVisible();
  await lead.locator('a:has-text("تعديل الطلب")').filter({ visible: true }).click();
  await lead.waitForURL(/\/edit$/);
  await expect(lead.locator("textarea[name=justification]")).toHaveValue(/حجم العمل/);
  await lead.fill("input[name=salaryMax]", "14000");
  await send(lead);
  await expect(lead.locator("[data-step=PENDING]").filter({ visible: true })).toBeVisible();
  await decide(mgr, id, "موافقة");

  // صار مسودة لدى الأخصائي، ولا يُنشر قبل كتابة إعلانه
  expect(await status(jobId)).toBe("DRAFT");
  await waitForMail(admin, mail("rec"), /أُسندت إلى فريق التوظيف/);
  await rec.goto("/ar/dashboard");
  await expect(rec.getByText("وظائف معتمدة تنتظر إعلانها")).toBeVisible();
  await rec.goto(`/ar/dashboard/jobs/${jobId}`);
  await expect(rec.getByText(/أكمل الموقع والوصف/)).toBeVisible();
  await expect(rec.locator('button:has-text("نشر الوظيفة"), button:has-text("إرسال للاعتماد")').filter({ visible: true })).toHaveCount(0);
  await writePosting(rec, jobId);
  await rec.locator('button:has-text("نشر الوظيفة")').click();
  await expect(rec.getByText("عرض صفحة الوظيفة العامة")).toBeVisible();
  expect(await status(jobId)).toBe("PUBLISHED");
  // بعد النشر لا يغيّر الأخصائي ما اعتُمد
  await rec.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await rec.fill("input[name=titleAr]", `مدير مالي ${id}`);
  await rec.click('button:has-text("حفظ")');
  await expect(rec.locator("form [role=alert]")).toContainText("ما اعتُمد في طلب الاحتياج");
  await lead.goto(`${LIST}/${jobId}`);
  await expect(lead.getByText("يستقبل الطلبات")).toBeVisible();
  await expect(lead.getByText(`rec ${id}`)).toBeVisible();
  await expect(lead.getByText("فتح الوظيفة")).toHaveCount(0);

  // طلب ثانٍ: تغيير ما اعتُمد يعيده إلى الاعتماد
  await fillRequest(lead, `B${id}`, department);
  const second = await send(lead);
  await lead.locator('button:has-text("سحب الطلب")').filter({ visible: true }).click();
  await expect(lead.getByText("مسحوب", { exact: true }).filter({ visible: true })).toBeVisible();
  await lead.locator('a:has-text("تعديل الطلب")').filter({ visible: true }).click();
  await lead.waitForURL(/\/edit$/);
  await send(lead);
  await decide(mgr, `B${id}`, "موافقة");
  await writePosting(rec, second, "19000");
  await expect(rec.locator("[data-preapproved=false]").filter({ visible: true })).toBeVisible();
  await expect(rec.locator('button:has-text("نشر الوظيفة")').filter({ visible: true })).toHaveCount(0);
  // إعادة الرقم السابق لا تعيد الاعتماد
  await writePosting(rec, second, "15000");
  await expect(rec.locator("[data-preapproved=false]").filter({ visible: true })).toBeVisible();
  await rec.locator('button:has-text("إرسال للاعتماد")').filter({ visible: true }).click();
  await expect.poll(() => status(second)).toBe("PENDING_APPROVAL");

  // مدير التوظيف يغيّر المسؤول
  await mgr.goto(`/ar/dashboard/jobs/${second}`);
  await mgr.selectOption("select[name=recruiterId]", { label: `mgr ${id}` });
  await mgr.click('button:has-text("حفظ المسؤول")');
  await expect(mgr.getByText(`المسؤول: mgr ${id}`)).toBeVisible();

  await mgr.goto("/ar/dashboard/approvals");
  await mgr.locator("[data-approval-card=JOB]", { hasText: `B${id}` }).locator('button:has-text("موافقة")').click();
  await expect.poll(() => status(second)).toBe("PUBLISHED");

  // طلب أُعيد ولم يتابعه صاحبه يسحبه من يعتمد الوظائف. وأخصائي تغيّر دوره يترك وظائفه لزملائه
  await fillRequest(lead, `C${id}`, department);
  const third = await send(lead);
  await decide(mgr, `C${id}`, "رفض وإعادة", "لا ميزانية");
  await mgr.goto(`${LIST}/${third}`);
  await mgr.click('button:has-text("سحب الطلب")');
  await expect(mgr.getByText("مسحوب", { exact: true })).toBeVisible();
  await expect(mgr.getByText("لا ميزانية")).toBeVisible();
  const owner = async () => (await sql(`select "recruiterId" r from "Job" where id = $1`, [second]))[0].r;
  expect(await owner()).not.toBeNull();
  await admin.goto(`/ar/dashboard/users?q=${encodeURIComponent(mail("mgr"))}`);
  await admin.locator("tr", { hasText: mail("mgr") }).locator("select[name=role]").selectOption("INTERVIEWER");
  await admin.locator("tr", { hasText: mail("mgr") }).locator('button:has-text("حفظ")').click();
  await expect.poll(owner).toBeNull();

  // شركة تشترط الطلب: لا وظيفة مباشرة، ولو كان النموذج مفتوحًا قبل التفعيل
  await rec.goto("/ar/dashboard/jobs/new");
  await rec.fill("input[name=titleAr]", `مباشرة ${id}`);
  await rec.fill("input[name=titleEn]", `Direct ${id}`);
  await rec.fill("input[name=location]", "الرياض");
  await rec.fill("textarea[name=descriptionAr]", "وصف كافٍ لوظيفة تجريبية في الشركة.");
  await rec.fill("textarea[name=descriptionEn]", "A long enough description for a test job.");
  await admin.goto("/ar/dashboard/companies");
  const card = admin.locator(`details[data-company="${company}"]`);
  await card.locator("> summary").click();
  await card.locator("input[name=requireRequisition]").check();
  await card.locator('button:text-is("حفظ")').click();
  await expect.poll(async () => (await sql(`select "requireRequisition" r from "Company" where id = $1`, [company]))[0].r).toBe(true);
  await rec.click('button:has-text("حفظ")');
  await expect(rec.locator("form [role=alert]")).toContainText("تشترط طلب احتياج");
  await rec.goto("/ar/dashboard/jobs/new");
  await expect(rec.getByText("الوظائف هنا تبدأ من طلب احتياج معتمد.")).toBeVisible();
  await expect(rec.locator("input[name=titleAr]").filter({ visible: true })).toHaveCount(0);

  await sql(`update "Job" set status = 'CLOSED' where "companyId" = $1`, [company]);
  await sql(`update "Company" set "archivedAt" = now() where id = $1`, [company]);
});
