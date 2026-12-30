import { expect, test } from "@playwright/test";
import { ADMIN, createPublishedJob, login, newPage, registerAndApply, sql, stamp } from "./helpers";

test("one city name across the job form, the public filter, the applicant profile and the candidate filter", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = stamp();
  const email = `city-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId, slug } = await createPublishedJob(admin, id);

  // كتابة أخرى في نموذج الوظيفة تُحفظ بالاسم الموحد
  await admin.goto(`/en/dashboard/jobs/${jobId}/edit`);
  const location = admin.locator("input[name=location]").filter({ visible: true });
  await expect(location).toHaveValue("Jeddah");
  await expect(admin.locator(`datalist[id="${await location.getAttribute("list")}"] option[value="Al Khobar"]`)).toHaveCount(1);
  await location.fill("al-khobar");
  await admin.getByRole("button", { name: "Save", exact: true }).filter({ visible: true }).click();
  await expect.poll(async () => (await sql(`select location from "Job" where id=$1`, [jobId]))[0].location).toBe("الخبر");
  // مدينة ثانية مفتوحة، فتظهر التصفية
  await createPublishedJob(admin, `${id}b`);

  const visitor = await newPage(browser);
  await expect(async () => {
    await visitor.goto(`/en/careers?q=${id}`);
    await visitor.locator("select[name=city]").filter({ visible: true }).selectOption({ label: "Al Khobar" }, { timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await visitor.getByRole("button", { name: "Search" }).filter({ visible: true }).click();
  await visitor.waitForURL(/city=/);
  const jobs = visitor.locator("a[href*='/careers/']").filter({ visible: true, hasText: id });
  await expect(jobs).toHaveCount(1);
  await expect(jobs).toContainText("Al Khobar");
  await visitor.goto(`/en/careers/${slug}`);
  const ld = JSON.parse((await visitor.locator('script[type="application/ld+json"]').first().textContent())!);
  expect(ld.jobLocation.address).toMatchObject({ addressLocality: "Al Khobar", addressCountry: "SA" });

  const applicant = await registerAndApply(browser, { slug, name: `App ${id}`, email, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  await applicant.goto("/ar/account/profile");
  await applicant.fill("input[name=city]", "Khobar");
  await applicant.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect.poll(async () => (await sql(`select p.city from "CandidateProfile" p join "User" u on u.id=p."userId" where u.email=$1`, [email]))[0].city).toBe("الخبر");

  const row = admin.getByRole("link", { name: `App ${id}` }).filter({ visible: true });
  await admin.goto(`/en/dashboard/candidates?job=${jobId}`);
  const city = admin.locator("input[name=city]").filter({ visible: true });
  await city.fill("Jeddah");
  await city.press("Enter");
  await admin.waitForURL(/city=Jeddah/);
  await expect(row).toHaveCount(0);
  await admin.goto(`/en/dashboard/candidates?job=${jobId}&city=khobar`);
  await expect(row).toBeVisible();
  await expect(admin.locator("tr", { has: row })).toContainText("Al Khobar");
});
