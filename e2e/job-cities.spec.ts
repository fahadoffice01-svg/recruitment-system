import { expect, test } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, login, newPage, registerAndApply, sql, stamp } from "./helpers";

test("one opening in several cities: one job, the applicant's choice, the filter and the offer", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const jobId = await createDraftJob(admin, id);
  const slug = await approveJob(admin);

  // متقدم سبق إضافة المدن، والوظيفة في جدة وحدها
  await registerAndApply(browser, { slug, name: `First ${id}`, email: mail("first"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  const cities = async (who: string) => (await sql(`select a.cities from "Application" a join "CandidateProfile" p on p.id=a."profileId" join "User" u on u.id=p."userId" where u.email=$1`, [mail(who)]))[0]?.cities;
  expect(await cities("first")).toEqual([]);

  // مكرر وفارغ يُهملان، والاسم يُوحَّد
  const edit = async (values: string[]) => {
    await admin.goto(`/ar/dashboard/jobs/${jobId}/edit`);
    const box = admin.locator("[data-other-cities]").filter({ visible: true });
    await expect(box).toBeVisible();
    while (await box.locator("input").count()) await box.locator('button[aria-label^="حذف"]').first().click();
    for (const [i, value] of values.entries()) {
      await box.getByRole("button", { name: "إضافة مدينة" }).click();
      await box.locator("input").nth(i).fill(value);
    }
    await admin.getByRole("button", { name: "حفظ", exact: true }).filter({ visible: true }).click();
  };
  const others = async () => (await sql(`select "otherLocations" o from "Job" where id=$1`, [jobId]))[0].o;
  await edit(["riyadh", "الرياض", "", "Jeddah", "Dammam"]);
  await expect.poll(others).toEqual(["الرياض", "الدمام"]);
  expect(await cities("first")).toEqual(["جدة"]);

  // الوظيفة تظهر مرة واحدة تحت أي مدينة منها
  const visitor = await newPage(browser);
  const card = visitor.locator("a[href*='/careers/']").filter({ visible: true, hasText: id });
  await expect(async () => {
    await visitor.goto(`/en/careers?q=${id}&city=Dammam`);
    await expect(card).toHaveCount(1, { timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await expect(card).toContainText("Jeddah, Riyadh, Dammam");
  await visitor.goto(`/en/careers?q=${id}&city=Abha`);
  await expect(card).toHaveCount(0);
  await visitor.goto(`/en/careers/${slug}`);
  const ld = JSON.parse((await visitor.locator('script[type="application/ld+json"]').first().textContent())!);
  expect(ld.jobLocation.map((p: { address: { addressLocality: string } }) => p.address.addressLocality)).toEqual(["Jeddah", "Riyadh", "Dammam"]);

  // المتقدم الثاني يختار، ولا يُقبل طلبه بلا مدينة
  const second = await newPage(browser);
  await second.goto(`/ar/register?next=${encodeURIComponent(`/careers/${slug}/apply`)}`);
  await second.fill("input[name=name]", `Second ${id}`);
  await second.fill("input[name=email]", mail("second"));
  await second.fill("input[name=password]", "candidate-pass-1");
  await second.check("input[name=consent]");
  await second.click("button[type=submit]");
  await second.waitForURL(/\/apply/);
  await second.setInputFiles("input[name=resume]", "tests/fixtures/sample-cv.pdf");
  await second.check('input[name^="q_"][value=yes]');
  await second.fill('input[type=number][name^="q_"]', "5");
  await second.check("input[name=consent]");
  await second.click('button:has-text("إرسال الطلب")');
  await expect(second.getByRole("alert").filter({ hasText: "اختر مدينة واحدة على الأقل" })).toBeVisible();
  await second.check('input[name=cities][value="الرياض"]');
  await second.click('button:has-text("إرسال الطلب")');
  await second.waitForURL(/account\?applied=/);
  await expect(second.locator("[data-cities]")).toContainText("الرياض");
  expect(await cities("second")).toEqual(["الرياض"]);

  // التصفية بمن يقبل العمل في المدينة
  const link = (name: string) => admin.getByRole("link", { name: `${name} ${id}` }).filter({ visible: true });
  await admin.goto(`/ar/dashboard/candidates?job=${jobId}`);
  await expect(link("First")).toBeVisible();
  await admin.locator("select[name=site]").filter({ visible: true }).selectOption("الرياض");
  await admin.locator("form[role=search]").filter({ visible: true }).locator("button[type=submit]").click();
  await admin.waitForURL(/site=/);
  await expect(link("First")).toHaveCount(0);
  await expect(link("Second")).toBeVisible();

  // العرض يحدد مدينة من مدن الوظيفة، والمقبولة الوحيدة مختارة سلفًا
  await link("Second").click();
  await admin.waitForURL(/\/applications\//);
  const appId = admin.url().split("/").pop()!;
  const form = admin.locator("form", { has: admin.locator("input[name=salary]") }).filter({ visible: true });
  await expect(form.locator("select[name=city]")).toHaveValue("الرياض");
  await expect(form.locator('select[name=city] option[value="الدمام"]')).toContainText("لم يخترها المتقدم");
  await form.locator("input[name=salary]").fill("9000");
  await form.locator("button[type=submit]").click();
  await expect(admin.locator("[data-offer-city]").filter({ visible: true })).toContainText("الرياض");
  expect(await sql(`select location from "Offer" where "applicationId"=$1`, [appId])).toEqual([{ location: "الرياض" }]);

  // مدينة عليها عرض لا تُحذف، وغيرها تُحذف
  await edit(["الدمام"]);
  await expect(admin.getByText("لا تُحذف مدينة عليها عرض قائم")).toBeVisible();
  expect(await others()).toEqual(["الرياض", "الدمام"]);
  await edit(["الرياض"]);
  await expect.poll(others).toEqual(["الرياض"]);

  await admin.goto(`/ar/dashboard/applications/${appId}`);
  await admin.locator('button:has-text("اعتماد العرض")').filter({ visible: true }).click();
  await expect(admin.locator("[data-offer=SENT]").filter({ visible: true })).toBeVisible();
  await second.goto("/ar/account");
  await expect(second.getByText("مدينة العمل: الرياض")).toBeVisible();

  // رُفض ثم حُذفت مدينته ثم أُعيد طلبه: العرض القديم لا يُقبل
  await sql(`update "Application" set status='REJECTED', "rejectionReason"='other', "closedAt"=now() where id=$1`, [appId]);
  await edit([]);
  await expect.poll(others).toEqual([]);
  await admin.goto(`/ar/dashboard/applications/${appId}`);
  await admin.getByRole("button", { name: "إعادة", exact: false }).filter({ visible: true }).first().click();
  await expect(admin.locator("[data-offer=EXPIRED]").filter({ visible: true })).toBeVisible();
});
