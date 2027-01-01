import { expect, test } from "@playwright/test";
import { ADMIN, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp } from "./helpers";

test("message templates are filled for each candidate in their own language", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId, slug } = await createPublishedJob(admin, id);
  for (const who of ["mona", "john"]) await registerAndApply(browser, { slug, name: `${who} ${id}`, email: mail(who), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  await sql(`update "User" set locale='en' where email=$1`, [mail("john")]);
  const bodies = (who: string) =>
    sql(`select m.body from "Message" m join "Application" a on a.id=m."applicationId" join "CandidateProfile" p on p.id=a."profileId" join "User" u on u.id=p."userId" where u.email=$1 order by m."createdAt"`, [mail(who)]).then((rows) => rows.map((r) => r.body as string));

  // قالب جديد: متغير غير معروف يُرفض
  const settings = "/ar/dashboard/settings/messages";
  await admin.goto(settings);
  const form = admin.locator("section", { hasText: "قالب جديد" }).filter({ visible: true }).locator("form");
  await form.locator("[name=nameAr]").fill(`تذكير ${id}`);
  await form.locator("[name=nameEn]").fill(`Reminder ${id}`);
  await form.locator("[name=bodyAr]").fill("مرحبًا {{الاسم}}، بخصوص {{job}}.");
  await form.locator("[name=bodyEn]").fill("Hello {{name}}, about {{job}}.");
  await form.locator("button[type=submit]").click();
  await expect(form.getByRole("alert")).toContainText("متغير غير معروف");
  await form.locator("[name=bodyAr]").fill("مرحبًا {{name}}، بخصوص {{job}}.");
  await form.locator("button[type=submit]").click();
  const row = admin.locator("[data-message-template]", { hasText: `تذكير ${id}` }).filter({ visible: true });
  await expect(row).toHaveCount(1);
  await expect(form.locator("[name=nameAr]")).toHaveValue("");

  // الأخصائي يستخدم القوالب ولا يديرها
  await createUser(admin, "Recruiter", mail("rec"), "staff-pass-123", "RECRUITER");
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "staff-pass-123");
  await rec.goto(settings);
  await expect(rec.locator("[data-message-template]")).toHaveCount(0);

  // مرشح واحد: القالب بلغته وباسمه، ويُعدّل قبل الإرسال
  const [john] = await sql(`select a.id from "Application" a join "CandidateProfile" p on p.id=a."profileId" join "User" u on u.id=p."userId" where u.email=$1`, [mail("john")]);
  await rec.goto(`/ar/dashboard/applications/${john.id}`);
  const box = rec.locator("[data-message-form]").filter({ visible: true });
  const insert = async (bar = box) => {
    await bar.getByLabel("القالب").selectOption({ label: `تذكير ${id}` });
    await bar.getByRole("button", { name: "إدراج" }).click();
  };
  const filled = `Hello john ${id}, about DevOps Engineer ${id}.`;
  await insert();
  await expect(box.locator("textarea")).toHaveValue(filled);
  // قالب بعد قالب يحل محله، وما كُتب يدويًا يبقى
  await insert();
  await expect(box.locator("textarea")).toHaveValue(filled);
  await box.locator("textarea").fill("Hi!");
  await insert();
  await expect(box.locator("textarea")).toHaveValue(`Hi!\n\n${filled}`);
  await box.locator("button[type=submit]").click();
  await expect(box.getByRole("status")).toBeVisible();
  expect(await bodies("john")).toEqual([`Hi!\n\n${filled}`]);

  // عدة مرشحين: كل واحد بلغته واسمه. والنص المعدّل يصل كما كُتب
  rec.on("dialog", (d) => d.accept());
  const bulk = async (edit?: string, meanwhile?: () => Promise<unknown>) => {
    await rec.goto(`/ar/dashboard/candidates?job=${jobId}`);
    const bar = rec.locator("[data-bulk-bar]").filter({ visible: true });
    await bar.locator("select[name=operation]").selectOption("message");
    await insert(bar);
    await expect(bar.locator("textarea")).toHaveValue("مرحبًا {{name}}، بخصوص {{job}}.");
    // الاختيار بعد الإدراج لا يفصل الرسالة عن قالبها
    await rec.locator("[data-select-all]").filter({ visible: true }).check();
    await meanwhile?.();
    if (edit) await bar.locator("textarea").fill(edit);
    await bar.locator("button[type=submit]").click();
  };
  const result = rec.getByText("تم التنفيذ على 2").filter({ visible: true });
  await bulk();
  await expect(result).toBeVisible();
  expect((await bodies("john")).at(-1)).toBe(filled);
  expect(await bodies("mona")).toEqual([`مرحبًا mona ${id}، بخصوص مهندس DevOps ${id}.`]);
  await bulk("أهلًا {{name}}، نراك غدًا.");
  await expect(result).toBeVisible();
  expect((await bodies("john")).at(-1)).toBe(`أهلًا john ${id}، نراك غدًا.`);
  await bulk("أهلًا {{nme}}");
  await expect(rec.getByText("متغير غير معروف").filter({ visible: true })).toBeVisible();
  expect(await bodies("mona")).toHaveLength(2);

  // قالب تغيّر بعد فتح الصفحة لا يُرسل نصه القديم
  await bulk(undefined, () => sql(`update "MessageTemplate" set "bodyAr"="bodyAr" || ' شكرًا.', "updatedAt"=now() where "nameEn"=$1`, [`Reminder ${id}`]));
  await expect(rec.getByText("تغيّر هذا القالب أو حُذف").filter({ visible: true })).toBeVisible();
  expect(await bodies("mona")).toHaveLength(2);

  // الحذف لا يمس ما أُرسل
  admin.on("dialog", (d) => d.accept());
  await admin.goto(settings);
  await row.locator("summary").click();
  await row.getByRole("button", { name: "حذف القالب" }).click();
  await expect(row).toHaveCount(0);
  expect(await bodies("mona")).toHaveLength(2);
});
