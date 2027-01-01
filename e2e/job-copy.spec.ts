import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createPublishedJob, createUser, login, newPage, sql, stamp } from "./helpers";

test("a new job starts from a previous one, and long lists are searched by typing", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId } = await createPublishedJob(admin, id);
  await sql(`update "Job" set openings=7, "closesAt"=now()+interval '9 days', "salaryMax"=17500, "interviewMinutes"=45 where id=$1`, [jobId]);
  await sql(`insert into "JobCriterion"(id,"jobId","nameAr","nameEn","order",weight) values ($1,$2,'الأتمتة','Automation',0,4)`, [`crit-${id}`, jobId]);

  // من صفحة الوظيفة: نسخة بأسئلتها ومعاييرها، دون مواعيدها وعدد شواغرها
  await admin.goto(`/ar/dashboard/jobs/${jobId}`);
  await admin.getByRole("link", { name: "نسخ الوظيفة" }).filter({ visible: true }).click();
  await admin.waitForURL(/jobs\/new\?from=/);
  const field = (page: Page, name: string) => page.locator(`[name=${name}]`).filter({ visible: true });
  await expect(field(admin, "titleAr")).toHaveValue(`مهندس DevOps ${id}`);
  await expect(field(admin, "openings")).toHaveValue("1");
  await expect(field(admin, "closesAt")).toHaveValue("");
  await expect(field(admin, "salaryMax")).toHaveValue("17500");
  await field(admin, "titleAr").fill(`نسخة ${id}`);
  await field(admin, "titleEn").fill(`Copy ${id}`);
  await admin.getByRole("button", { name: "حفظ", exact: true }).filter({ visible: true }).click();
  await admin.waitForURL((url) => /jobs\/(?!new)[^/]+$/.test(url.pathname) && !url.pathname.endsWith(jobId));
  const copyId = new URL(admin.url()).pathname.split("/").at(-1)!;
  // نسخها مرة أخرى يبدأ من الوظيفة نفسها، لا مما عُدّل في النسخة الأولى
  await admin.goto(`/ar/dashboard/jobs/${jobId}`);
  const again = admin.getByRole("link", { name: "نسخ الوظيفة" }).filter({ visible: true });
  await again.click();
  await expect(field(admin, "titleAr")).toHaveValue(`مهندس DevOps ${id}`);
  await field(admin, "titleAr").fill("تعديل متروك");
  await admin.getByRole("link", { name: "إلغاء" }).filter({ visible: true }).click();
  await admin.waitForURL(/dashboard\/jobs$/);
  await admin.getByRole("link", { name: `مهندس DevOps ${id}` }).filter({ visible: true }).click();
  await again.click();
  await admin.waitForURL(/jobs\/new\?from=/);
  await expect(field(admin, "titleAr")).toHaveValue(`مهندس DevOps ${id}`);
  const content = (job: string) =>
    sql(
      `select j.status, j."descriptionAr", j."interviewMinutes", j.openings, j."closesAt",
        (select json_agg(json_build_array(q."textAr", q.type, q."requiredAnswer", q."isKnockout", q.weight) order by q."order") from "ScreeningQuestion" q where q."jobId"=j.id) questions,
        (select json_agg(json_build_array(c."nameAr", c.weight) order by c."order") from "JobCriterion" c where c."jobId"=j.id) criteria,
        (select json_agg(s."nameAr" order by s."order") from "PipelineStage" s where s."jobId"=j.id) stages
       from "Job" j where j.id=$1`,
      [job],
    ).then((rows) => rows[0]);
  const [source, copy] = [await content(jobId), await content(copyId)];
  expect(copy).toEqual({ ...source, status: "DRAFT", openings: 1, closesAt: null });
  expect(copy.questions).toHaveLength(2);
  expect(copy.criteria).toEqual([["الأتمتة", 4]]);

  // ملء إعلان قائم: المحتوى يتغير، والمسمى والراتب كما اعتُمدا. والحقل يُختار منه بلوحة المفاتيح
  await sql(`update "Job" set "descriptionAr"='', "descriptionEn"='', "salaryMax"=9000 where id=$1`, [copyId]);
  await sql(`delete from "ScreeningQuestion" where "jobId"=$1`, [copyId]);
  await admin.goto(`/ar/dashboard/jobs/${copyId}/edit`);
  const picker = admin.getByRole("combobox", { name: "املأ الإعلان من وظيفة سابقة" }).filter({ visible: true });
  await picker.fill(`لا وظيفة ${id}x`);
  await expect(admin.locator("[data-job-picker] [role=status]", { hasText: "لا توجد وظيفة بهذا المسمى." })).toHaveCount(1);
  await picker.press("Escape");
  await expect(picker).toHaveValue("");
  await picker.fill(`devops ${id}`);
  await expect(admin.locator("[data-job-picker] [role=option]")).toHaveCount(1);
  await picker.press("Enter");
  await expect(picker).toHaveValue(`مهندس DevOps ${id}`);
  // تعديل لم يُحفظ لا يُمحى دون سؤال
  await field(admin, "titleEn").fill("Unsaved");
  admin.once("dialog", (d) => d.dismiss());
  await admin.getByRole("button", { name: "تعبئة" }).filter({ visible: true }).click();
  await expect(field(admin, "titleEn")).toHaveValue("Unsaved");
  admin.once("dialog", (d) => d.accept());
  await admin.getByRole("button", { name: "تعبئة" }).filter({ visible: true }).click();
  await admin.waitForURL(/edit\?from=/);
  await expect(field(admin, "titleAr")).toHaveValue(`نسخة ${id}`);
  await expect(field(admin, "salaryMax")).toHaveValue("9000");
  await expect(field(admin, "descriptionAr")).toHaveValue(source.descriptionAr);
  await admin.getByRole("button", { name: "حفظ", exact: true }).filter({ visible: true }).click();
  await admin.waitForURL(new RegExp(`jobs/${copyId}$`));
  expect((await content(copyId)).questions).toEqual(source.questions);

  // التصفية بالوظيفة في صفحة المرشحين
  await admin.goto("/ar/dashboard/candidates");
  const filter = admin.getByRole("combobox", { name: "الوظيفة", exact: true }).filter({ visible: true });
  await filter.fill(`نسخه ${id}`);
  await admin.locator("[data-job-picker] [role=option]").first().click();
  await filter.press("Enter");
  await admin.waitForURL(new RegExp(`job=${copyId}`));
  await expect(filter).toHaveValue(`نسخة ${id}`);
  // فتح القائمة ثم Enter لا يبدّل الاختيار
  await filter.click();
  await expect(admin.locator("[data-job-picker] [role=option]").nth(1)).toBeVisible();
  await Promise.all([admin.waitForEvent("load"), filter.press("Enter")]);
  await expect(filter).toHaveValue(`نسخة ${id}`);
  // كتابة المسمى كاملًا تُبقي نتائجه وحدها
  await filter.fill(`نسخة ${id} `);
  await filter.fill(`نسخة ${id}`);
  await expect(admin.locator("[data-job-picker] [role=option]")).toHaveCount(1);
  await filter.press("Escape");
  // تفريغ الحقل يلغي التصفية
  await filter.fill("");
  await filter.press("Tab");
  await admin.locator("form[role=search]").filter({ visible: true }).locator("button[type=submit]").first().click();
  await admin.waitForURL(/job=(&|$)/);

  // من لا يرى الوظائف لا يصل إلى أسمائها
  await createUser(admin, `Viewer ${id}`, mail("viewer"), "staff-pass-123", "INTERVIEWER");
  const viewer = await newPage(browser);
  await login(viewer, mail("viewer"), "staff-pass-123");
  expect((await viewer.request.get(`/api/options/jobs?q=${id}`)).status()).toBe(404);
  await viewer.goto(`/ar/dashboard/requisitions/new?from=${jobId}`);
  await expect(field(viewer, "titleAr")).toHaveValue("");
  const guest = await newPage(browser);
  expect((await guest.request.get(`/api/options/jobs?q=${id}`)).status()).toBe(401);
  await admin.goto(`/ar/dashboard/requisitions/new?from=${jobId}`);
  await expect(field(admin, "titleAr")).toHaveValue(`مهندس DevOps ${id}`);
});
