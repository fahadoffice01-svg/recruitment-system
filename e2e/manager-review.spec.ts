import { expect, test } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

test("the hiring manager reviews only the candidates sent to them and the team decides", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Lead ${id}`, mail("lead"), "staff-pass-1", "INTERVIEWER");
  await createUser(admin, `Other ${id}`, mail("other"), "staff-pass-1", "INTERVIEWER");
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "staff-pass-1", "RECRUITER");
  const jobId = await createDraftJob(admin, id);
  const slug = await approveJob(admin);
  const names = [`سارة ${id}`, `Omar ${id}`, `نورة ${id}`];
  for (const [i, name] of names.entries()) {
    await registerAndApply(browser, { slug, name, email: mail(`c${i}`), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" });
  }
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "staff-pass-1");
  const appId = async (name: string) => {
    await rec.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
    return (await rec.locator("li[data-card]", { hasText: name }).getAttribute("data-card"))!;
  };
  const [first, second, third] = [await appId(names[0]), await appId(names[1]), await appId(names[2])];

  // بلا مدير مباشر لا إرسال، ثم يُحدد
  await rec.goto(`/ar/dashboard/applications/${first}`);
  await expect(rec.getByText("لا يوجد مدير مباشر نشط")).toBeVisible();
  await rec.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await rec.selectOption("select[name=hiringManagerId]", { label: `Lead ${id}` });
  await rec.click('button:has-text("حفظ")');
  await rec.waitForURL(new RegExp(`/jobs/${jobId}$`));

  // قائمة مختصرة من مرشحين اثنين، ورسالة واحدة
  await rec.goto(`/ar/dashboard/candidates?job=${jobId}`);
  for (const name of names.slice(0, 2)) await rec.locator("tr", { hasText: name }).locator("input[name=ids]").check();
  const bar = rec.locator("[data-bulk-bar]");
  await bar.locator("select[name=operation]").selectOption("review");
  await bar.locator("button").click();
  await expect(rec.locator("[role=status]")).toContainText("تم التنفيذ على 2");
  await waitForMail(rec, mail("lead"), /مرشحون ينتظرون رأيك/);

  // المدير يرى من أُرسل إليه فقط، بلا بريدهم
  const lead = await newPage(browser);
  await login(lead, mail("lead"), "staff-pass-1");
  await expect(lead.locator('[data-queue="reviews"] [data-count]')).toHaveText("2");
  await lead.goto("/ar/dashboard/reviews");
  const review = (name: string) => lead.locator("[data-review]", { hasText: name }).filter({ visible: true });
  await expect(lead.locator("[data-review]").filter({ visible: true })).toHaveCount(2);
  expect(await lead.content()).not.toContain(mail("c0"));
  const cv = await review(names[0]).locator('a[href^="/api/resumes/"]').getAttribute("href");
  expect((await lead.request.get(cv!)).status()).toBe(200);
  await lead.goto(`/ar/dashboard/applications/${third}`);
  await expect(lead).toHaveURL(/\/ar\/dashboard$/);
  const other = await newPage(browser);
  await login(other, mail("other"), "staff-pass-1");
  expect((await other.request.get(cv!)).status()).toBe(404);
  await other.goto(`/ar/dashboard/applications/${first}`);
  await expect(other).toHaveURL(/\/ar\/dashboard$/);

  // المتأخر يصله تذكير
  await sql(`UPDATE "ManagerReview" SET "createdAt" = '2020-01-01' WHERE "applicationId" = $1`, [first]);
  await runAutomationNow(admin);
  await waitForMail(admin, mail("lead"), /تذكير: مرشحون ينتظرون رأيك/);

  // الاعتذار يحتاج سببًا، والقبول من صفحة المرشح
  await lead.goto("/ar/dashboard/reviews");
  await review(names[1]).locator('button:has-text("اعتذار")').click();
  await expect(review(names[1]).locator("[role=alert]")).toContainText("اكتب سبب الاعتذار");
  await review(names[1]).locator("textarea").fill("يحتاج خبرة سحابية");
  await review(names[1]).locator('button:has-text("اعتذار")').click();
  await expect(review(names[1])).toHaveCount(0);
  await lead.goto(`/ar/dashboard/applications/${first}`);
  await lead.click('button:has-text("قبول للمقابلة")');
  await expect(lead.locator("[data-review-status=ACCEPTED]")).toBeVisible();
  await waitForMail(rec, mail("rec"), /رأي المدير المباشر في .*قبول المرشح/);

  // المرشح يبقى نشطًا، والقرار ظاهر لفريق التوظيف
  await rec.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  await expect(rec.locator("li[data-card]", { hasText: names[0] }).locator("[data-card-review=ACCEPTED]")).toBeVisible();
  await expect(rec.locator("li[data-card]", { hasText: names[1] }).locator("[data-card-review=DECLINED]")).toBeVisible();
  await rec.goto(`/ar/dashboard/candidates?job=${jobId}&queue=accepted`);
  await expect(rec.locator("tbody tr")).toHaveCount(1);
  // بعد الخطوة التالية يخرج من القائمة
  await rec.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  await rec.locator("li[data-card]", { hasText: names[0] }).locator("select").selectOption({ label: "فرز أولي" });
  await expect(rec.locator("[aria-busy=true]")).toHaveCount(0);
  await rec.goto(`/ar/dashboard/candidates?job=${jobId}&queue=accepted`);
  await expect(rec.locator("tbody tr")).toHaveCount(0);
  await rec.goto(`/ar/dashboard/applications/${second}`);
  await expect(rec.getByText("يحتاج خبرة سحابية")).toBeVisible();
  await rec.click('button:has-text("طلب رأيه مرة أخرى")');
  await expect(rec.locator("[data-review-status=PENDING]")).toBeVisible();
  // مدير جديد يرث من ينتظر الرأي ويصله بريد
  await rec.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await rec.selectOption("select[name=hiringManagerId]", { label: `Other ${id}` });
  await rec.click('button:has-text("حفظ")');
  await rec.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await waitForMail(rec, mail("other"), /مرشحون ينتظرون رأيك/);
  await rec.goto(`/ar/dashboard/candidates?job=${jobId}&queue=declined`);
  await expect(rec.locator("tbody tr")).toHaveCount(0);
});
