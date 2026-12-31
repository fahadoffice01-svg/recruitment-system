import { expect, test } from "@playwright/test";
import { ADMIN, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp } from "./helpers";

test("search finds people however their name is written, and jobs by title or by owner", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const phone = `5${String(Math.random()).slice(2, 10).padEnd(8, "7")}`;
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId, slug } = await createPublishedJob(admin, id);
  const apply = (name: string, who: string) => registerAndApply(browser, { slug, name, email: mail(who), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  await apply(`أحمد العنزي ${id}`, "ahmad");
  await apply(`Sara Hana ${id}`, "sara");
  // نص سيرة كما يخرج من بعض ملفات PDF العربية، ومهارة من حرفين
  const resume = `(select r.id from "Resume" r join "CandidateProfile" p on p.id=r."profileId" join "User" u on u.id=p."userId" where u.email=$2)`;
  await sql(`update "Resume" set "extractedText"=$1 where id=${resume}`, ["ﻣﻬﻨﺪﺱ ﺷﺒﻜﺎﺕ، لديه خبرة وHR وC++", mail("ahmad")]);
  await sql(`update "Resume" set "extractedText"=$1 where id=${resume}`, ["Worked through many projects", mail("sara")]);
  await sql(`update "CandidateProfile" set phone=$1 where "userId"=(select id from "User" where email=$2)`, [`+966 ${phone.slice(0, 2)} ${phone.slice(2, 5)} ${phone.slice(5)}`, mail("ahmad")]);

  const rows = admin.locator("tbody tr").filter({ visible: true });
  const search = async (q: string, job = jobId) => {
    await admin.goto(`/ar/dashboard/candidates?${new URLSearchParams({ q, job })}`);
    await expect(admin.getByRole("heading", { name: "المرشحون" }).filter({ visible: true })).toBeVisible();
    return (await rows.locator("a").allTextContents()).map((x) => (x.includes("Sara") ? "sara" : "ahmad"));
  };
  for (const q of ["احمد", "أَحمد", "العنزى أحمد", "مهندس شبكات", "احمد شبكات", "HR", "c++", `0${phone}`, phone.slice(-7), mail("ahmad")]) expect(await search(q), q).toEqual(["ahmad"]);
  expect(await search(id)).toHaveLength(2);
  expect(await search("sara THROUGH")).toEqual(["sara"]);
  expect(await search("سارة شبكات")).toEqual([]);
  expect(await search("100%")).toEqual([]);

  // الملف المصدّر يحمل البحث نفسه
  const file = await admin.request.get(`/api/exports/candidates?${new URLSearchParams({ q: "احمد", job: jobId, locale: "ar" })}`);
  expect(file.headers()["content-type"]).toContain("spreadsheet");

  // الوظائف: بحث بالمسمى دون فرق في الكتابة، و"وظائفي" لمن هو أخصائيها أو مديرها
  await createUser(admin, "Recruiter", mail("rec"), "staff-pass-123", "RECRUITER");
  const other = `محاسبة ${id}`;
  await sql(`insert into "Job"(id,slug,"titleAr","titleEn","descriptionAr","descriptionEn",location,status,"updatedAt","companyId","recruiterId")
    select $1,$1,$2,$3,'-','-','جدة','CLOSED',now(),"companyId",(select id from "User" where email=$4) from "Job" where id=$5`, [`job-${id}`, other, `Accountant ${id}`, mail("rec"), jobId]);
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "staff-pass-123");
  const jobs = rec.locator("tbody tr").filter({ visible: true });
  const form = rec.locator("form[role=search]").filter({ visible: true });
  await rec.goto("/ar/dashboard/jobs");
  await form.locator("input[name=q]").fill(id);
  await form.locator("button[type=submit]").click();
  await rec.waitForURL(/q=/);
  await expect(jobs).toHaveCount(2);
  await expect(form).toContainText("وظيفتان");
  await form.locator("input[name=mine]").check();
  await form.locator("button[type=submit]").click();
  await rec.waitForURL(/mine=1/);
  await expect(jobs).toHaveCount(1);
  await expect(jobs).toContainText(other);
  // التبويب يُبقي البحث
  await rec.getByRole("link", { name: "منشورة", exact: true }).filter({ visible: true }).click();
  await rec.waitForURL(/status=PUBLISHED/);
  expect(rec.url()).toContain("mine=1");
  await expect(jobs).toHaveCount(0);
  await rec.goto(`/ar/dashboard/jobs?q=${encodeURIComponent(`محاسبه ${id}`)}`);
  await expect(jobs).toHaveCount(1);
});

test("careers shows every open job, page by page", async ({ browser }) => {
  const id = stamp();
  await sql(`insert into "Job"(id,slug,"titleAr","titleEn","descriptionAr","descriptionEn",location,status,"publishedAt","updatedAt","companyId")
    select 'p'||g||'-'||$1,'p'||g||'-'||$1,'صفحة '||$1,'Paged '||$1,'-','-','جدة','PUBLISHED',now(),now(),(select id from "Company" order by "createdAt" limit 1) from generate_series(1,31) g`, [id]);
  try {
    const visitor = await newPage(browser);
    const cards = visitor.locator("a[href*='/careers/p']").filter({ visible: true, hasText: id });
    await visitor.goto(`/en/careers?q=${id}`);
    await expect(cards).toHaveCount(30);
    await expect(visitor.getByText("31 job").filter({ visible: true })).toBeVisible();
    await visitor.getByRole("link", { name: "Next" }).filter({ visible: true }).click();
    await visitor.waitForURL(/page=2/);
    await expect(cards).toHaveCount(1);
  } finally {
    await sql(`delete from "Job" where slug like $1`, [`p%-${id}`]);
  }
});
