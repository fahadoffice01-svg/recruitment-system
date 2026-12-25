import { expect, test, type Page } from "@playwright/test";
import { ADMIN, MAILPIT, createPublishedJob, login, newPage, registerAndApply, sql, stamp } from "./helpers";

const LOGO = "tests/fixtures/logo.png";

const card = async (page: Page, id: string) => {
  await page.goto("/ar/dashboard/companies");
  const card = page.locator(`details[data-company="${id}"]`);
  await card.locator("> summary").click();
  return card;
};

test("a company logo reaches the job page and emails, and only images are accepted", async ({ browser }) => {
  test.setTimeout(150_000);
  const id = stamp();
  const companyId = `identity-${id}`;
  const name = `شركة الهوية ${id}`;
  await sql(`insert into "Company" (id, "nameAr", "nameEn", "updatedAt") values ($1, $2, $3, now())`, [companyId, name, `Identity ${id}`]);
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const logoOf = async () => (await sql(`select logo from "Company" where id = $1`, [companyId]))[0].logo as string | null;

  // ملف SVG باسم PNG مرفوض، وكذلك الكبير
  let form = (await card(admin, companyId)).locator("[data-logo-form]");
  await form.locator("input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>") });
  await form.locator('button[value="set"]').click();
  await expect(form.getByRole("alert")).toContainText("PNG أو JPEG");
  await form.locator("input[type=file]").setInputFiles({ name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(600 * 1024) });
  await form.locator('button[value="set"]').click();
  await expect(form.getByRole("alert")).toContainText("512");
  expect(await logoOf()).toBeNull();

  await form.locator("input[type=file]").setInputFiles(LOGO);
  await form.locator('button[value="set"]').click();
  await expect(form.getByRole("img", { name })).toBeVisible();
  const first = (await logoOf())!;

  // الشعار في الإعلان لزائر بلا حساب
  const job = await createPublishedJob(admin, `I${id}`);
  await sql(`update "Job" set "companyId" = $2 where id = $1`, [job.jobId, companyId]);
  // الحفظ يجدد نسخة الإعلان المخزنة، والشعار السابق يُحذف
  form = (await card(admin, companyId)).locator("[data-logo-form]");
  await form.locator("input[type=file]").setInputFiles(LOGO);
  await form.locator('button[value="set"]').click();
  await expect.poll(logoOf).not.toBe(first);
  const second = (await logoOf())!;
  const visitor = await newPage(browser);
  await visitor.goto(`/ar/careers/${job.slug}`);
  const image = visitor.locator("main").getByRole("img", { name });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  expect(await visitor.locator('script[type="application/ld+json"]').innerText()).toContain(second);
  const served = await visitor.request.get(`/api/logos/${second}`);
  expect(served.headers()["content-type"]).toBe("image/png");
  expect(served.headers()["x-content-type-options"]).toBe("nosniff");
  expect((await visitor.request.get(`/api/logos/${first}`)).status()).toBe(404);

  // الشعار داخل الرسالة نفسها، لا رابط خارجي
  const email = `logo-${id}@example.com`;
  await registerAndApply(browser, { slug: job.slug, name: `Noura ${id}`, email, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  let message: { HTML: string; Inline: { ContentID: string }[] } | undefined;
  await expect.poll(async () => {
    const found = await (await visitor.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    if (!found.messages?.length) return false;
    message = await (await visitor.request.get(`${MAILPIT}/api/v1/message/${found.messages[0].ID}`)).json();
    return true;
  }, { timeout: 30_000 }).toBe(true);
  expect(message!.HTML).toContain(`src="cid:company-logo"`);
  expect(message!.HTML).toContain(name);
  expect(message!.Inline.map((i) => i.ContentID)).toEqual(["company-logo"]);

  // صفحة قديمة لا تحذف شعارًا رُفع بعد فتحها، ثم الحذف يعيد الاسم ويوقف الرابط
  form = (await card(admin, companyId)).locator("[data-logo-form]");
  await sql(`update "Company" set logo = 'newer.png' where id = $1`, [companyId]);
  await form.locator('button[value="remove"]').click();
  await expect(form.getByRole("alert")).toContainText("تغيرت بيانات الشركة");
  await sql(`update "Company" set logo = $2 where id = $1`, [companyId, second]);
  form = (await card(admin, companyId)).locator("[data-logo-form]");
  await form.locator('button[value="remove"]').click();
  await expect(form.getByRole("img")).toHaveCount(0);
  expect((await visitor.request.get(`/api/logos/${second}`)).status()).toBe(404);
  await sql(`update "Company" set "archivedAt" = now() where id = $1`, [companyId]);
});

test("a department can be renamed and grouped by sector in reports", async ({ browser }) => {
  test.setTimeout(150_000);
  const id = stamp();
  const sector = `قطاع التقنية ${id}`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await admin.goto("/ar/dashboard/departments");
  const add = admin.locator("form", { has: admin.locator('button:has-text("إضافة قسم")') });
  await add.locator("input[name=nameAr]").fill(`قسم ${id}`);
  await add.locator("input[name=nameEn]").fill(`Dept ${id}`);
  await add.locator('button:has-text("إضافة قسم")').click();
  const row = admin.locator("li[data-department]", { hasText: `قسم ${id}` });
  await expect(row).toBeVisible();
  const departmentId = await row.getAttribute("data-department");
  const edited = admin.locator(`li[data-department="${departmentId}"]`);
  await edited.locator("summary").click();
  // تعديل زميل بعد فتح الصفحة لا يُمحى
  await sql(`update "Department" set "updatedAt" = now() where id = $1`, [departmentId]);
  await edited.locator("button[type=submit]").click();
  await expect(edited.getByRole("alert")).toBeVisible();
  await admin.reload();
  await edited.locator("summary").click();
  await edited.locator("input[name=nameAr]").fill(`المنصات ${id}`);
  await edited.locator("input[name=sector]").fill(sector);
  await edited.locator("button[type=submit]").click();
  await expect(edited.getByRole("status")).toBeVisible();
  await expect(edited.locator("summary")).toContainText(sector);
  await expect(edited.locator("input[name=nameAr]")).toHaveValue(`المنصات ${id}`);

  const job = await createPublishedJob(admin, `S${id}`);
  await sql(`update "Job" set "departmentId" = $2 where id = $1`, [job.jobId, departmentId]);
  await registerAndApply(browser, { slug: job.slug, name: `Huda ${id}`, email: `huda-${id}@example.com`, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  await admin.goto("/ar/dashboard/reports?period=30");
  await expect(admin.getByRole("row", { name: new RegExp(`^${sector} 1 1 0 0`) })).toBeVisible();
  await expect(admin.getByRole("row", { name: new RegExp(`المنصات ${id}`) })).toBeVisible();
});
