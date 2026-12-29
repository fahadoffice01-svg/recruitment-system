import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { ADMIN, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp } from "./helpers";

const sheets = (file: Buffer | Uint8Array) => {
  const files = unzipSync(new Uint8Array(file));
  return Object.keys(files).filter((f) => f.startsWith("xl/worksheets/")).map((f) => new TextDecoder().decode(files[f]));
};

test("candidate and report exports: filter, permission, company scope, contact choice and log", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId, slug } = await createPublishedJob(admin, id);
  const [email, other] = [mail("sara"), mail("omar")];
  for (const to of [email, other]) await registerAndApply(browser, { slug, name: `App ${id}`, email: to, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  // نص يبدأ بعلامة = يصل نصًا لا صيغة
  await sql(`update "User" set name = $2 where email = $1`, [email, `=1+1 ${id}`]);
  await sql(`update "CandidateProfile" set phone = '+966500000001' where "userId" = (select id from "User" where email = $1)`, [email]);
  await sql(`update "Application" set status = 'WITHDRAWN' where "profileId" = (select p.id from "CandidateProfile" p join "User" u on u.id = p."userId" where u.email = $1)`, [other]);

  const exportFrom = async (page: Page, contact: boolean) => {
    const box = page.locator("details[data-export]").filter({ visible: true });
    await box.locator("summary").click();
    if (contact) await box.locator("input[name=contact]").check();
    const [file] = await Promise.all([page.waitForEvent("download"), box.locator("button[type=submit]").click()]);
    expect(file.suggestedFilename()).toMatch(/^candidates-\d{4}-\d\d-\d\d\.xlsx$/);
    return sheets(readFileSync((await file.path())!))[0];
  };

  // ما في التصفية فقط، وبلا بيانات تواصل ما لم تُطلب
  await admin.goto(`/ar/dashboard/candidates?job=${jobId}&status=ACTIVE&q=${id}`);
  const plain = await exportFrom(admin, false);
  expect(plain.match(/<row>/g)).toHaveLength(2);
  expect(plain).toContain(`=1+1 ${id}`);
  expect(plain).not.toContain(email);
  expect(plain).not.toContain("+966500000001");
  await admin.goto(`/ar/dashboard/candidates?job=${jobId}`);
  const full = await exportFrom(admin, true);
  expect(full.match(/<row>/g)).toHaveLength(3);
  for (const text of [email, other, "+966500000001"]) expect(full).toContain(text);

  // السجل بلا نص البحث، ويظهر لمدير النظام
  const logs = await sql(`select metadata from "ActivityLog" where action = 'candidates.exported' and metadata->>'job' = $1 order by "createdAt"`, [jobId]);
  expect(logs.map((l) => l.metadata)).toEqual([
    { count: 1, contact: false, search: true, job: jobId, status: "ACTIVE" },
    { count: 2, contact: true, search: false, job: jobId },
  ]);
  await admin.goto("/ar/dashboard/data-requests");
  await expect(admin.locator("[data-exports] li").first()).toContainText("طلبان مع البريد والجوال");

  // الأخصائي يعمل على المرشحين ولا يصدّرهم، لا من الصفحة ولا من الرابط
  const url = `/api/exports/candidates?job=${jobId}&contact=on`;
  await createUser(admin, `Rec ${id}`, mail("rec"), "staff-pass-1", "RECRUITER");
  const recruiter = await newPage(browser);
  expect((await recruiter.request.get(url)).status()).toBe(401);
  await login(recruiter, mail("rec"), "staff-pass-1");
  await recruiter.goto(`/ar/dashboard/candidates?job=${jobId}`);
  await expect(recruiter.locator("main table").filter({ visible: true })).toBeVisible();
  await expect(recruiter.locator("details[data-export]")).toHaveCount(0);
  expect((await recruiter.request.get(url)).status()).toBe(404);
  expect((await recruiter.request.get("/api/exports/reports")).status()).toBe(404);

  // شركة مؤرشفة، فلا تظهر في شاشات الاختبارات الأخرى
  // مدير شركة أخرى يصدّر من شركته فقط، ولو كتب معرّف الوظيفة
  const [company] = await sql(`insert into "Company" (id, "nameAr", "nameEn", "updatedAt", "archivedAt") values ($1, $2, $2, now(), now()) returning id`, [`co${id}`, `Other ${id}`]);
  await createUser(admin, `Hr ${id}`, mail("hr"), "staff-pass-1", "HR_MANAGER");
  await sql(`update "User" set "companyId" = $2 where email = $1`, [mail("hr"), company.id]);
  const manager = await newPage(browser);
  await login(manager, mail("hr"), "staff-pass-1");
  const outside = await manager.request.get(url);
  expect(outside.status()).toBe(200);
  expect(sheets(await outside.body())[0].match(/<row>/g)).toHaveLength(1);

  // التقرير بلا أسماء
  await admin.goto("/ar/dashboard/reports?period=30");
  const [report] = await Promise.all([admin.waitForEvent("download"), admin.locator('a:has-text("تصدير إلى Excel")').filter({ visible: true }).click()]);
  const pages = sheets(readFileSync((await report.path())!));
  expect(pages.length).toBeGreaterThanOrEqual(4);
  expect(pages[1]).toContain(id);
  expect(pages.join()).not.toContain(`=1+1 ${id}`);

  await sql(`delete from "User" where email = $1`, [mail("hr")]);
  await sql(`delete from "Company" where id = $1`, [company.id]);
});
