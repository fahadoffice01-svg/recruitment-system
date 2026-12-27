import { expect, test } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, runAutomationNow, sql, stamp, waitForMail } from "./helpers";

test("accepted candidates get a ready invitation, late feedback is chased and criteria are weighted", async ({ browser }) => {
  test.setTimeout(280_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Lead ${id}`, mail("lead"), "staff-pass-1", "INTERVIEWER");
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "staff-pass-1", "RECRUITER");
  const jobId = await createDraftJob(admin, id);

  // مدير مباشر، وتفاصيل المقابلة الأولى، ومعياران بأهمية مختلفة
  await admin.goto(`/ar/dashboard/jobs/${jobId}/edit`);
  await admin.selectOption("select[name=hiringManagerId]", { label: `Lead ${id}` });
  await admin.selectOption("select[name=interviewType]", "TECHNICAL");
  await admin.fill("input[name=interviewMinutes]", "45");
  await admin.fill("input[name=interviewUrl]", "https://meet.example.com/room");
  for (const [ar, en, weight] of [["المعرفة التقنية", "Technical", "3"], ["التواصل", "Communication", "1"]]) {
    await admin.click('button:has-text("إضافة معيار")');
    const row = admin.locator("li[data-criterion]").last();
    await row.locator("input").nth(0).fill(ar);
    await row.locator("input").nth(1).fill(en);
    await row.locator("select[data-criterion-weight]").selectOption(weight);
  }
  await admin.click('button:has-text("حفظ")');
  await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  await expect(admin.getByText("الوزن: 3")).toBeVisible();
  const slug = await approveJob(admin);
  const names = [`سارة ${id}`, `Omar ${id}`];
  const candidates = [];
  for (const [i, name] of names.entries()) {
    candidates.push(await registerAndApply(browser, { slug, name, email: mail(`c${i}`), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" }));
  }
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "staff-pass-1");
  await rec.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  const apps: string[] = [];
  for (const name of names) apps.push((await rec.locator("li[data-card]", { hasText: name }).getAttribute("data-card"))!);

  const lead = await newPage(browser);
  await login(lead, mail("lead"), "staff-pass-1");
  for (const app of apps) {
    await rec.goto(`/ar/dashboard/applications/${app}`);
    await rec.click('button:has-text("إرسال إلى المدير المباشر")');
    await expect(rec.locator("[data-review-status=PENDING]")).toBeVisible();
    await lead.goto(`/ar/dashboard/applications/${app}`);
    await lead.click('button:has-text("قبول للمقابلة")');
    await expect(lead.locator("[data-review-status=ACCEPTED]")).toBeVisible();
  }
  await runAutomationNow(admin);

  // الاقتراح ينتظر ضغطة: لا بريد قبلها، والمرشح في قائمة الدعوات وحدها
  const list = async (queue: string) => {
    await rec.goto(`/ar/dashboard/candidates?job=${jobId}&queue=${queue}`);
    return rec.locator("tbody tr").filter({ visible: true });
  };
  await expect(await list("ready")).toHaveCount(2);
  await expect(await list("accepted")).toHaveCount(0);
  await rec.goto(`/ar/dashboard/applications/${apps[1]}`);
  const ready = rec.locator("form[data-ready-invite]").filter({ visible: true });
  await ready.locator('button:has-text("لا ترسلها")').click();
  await expect(ready).toHaveCount(0);
  await expect(await list("accepted")).toHaveCount(1);
  await runAutomationNow(admin);
  await expect(await list("ready")).toHaveCount(1);

  // المدير بلا وقت متاح: رسالة واضحة ولا دعوة
  const blockLead = (on: boolean) => sql(`UPDATE "User" SET "customAvailability" = $2 WHERE "email" = $1`, [mail("lead"), on]);
  await blockLead(true);
  await rec.goto(`/ar/dashboard/applications/${apps[0]}`);
  await expect(ready).toContainText("مقابلة تقنية");
  await expect(ready).toContainText("45");
  await ready.locator('button:has-text("إرسال الدعوة")').click();
  await expect(ready.locator("[role=alert]")).toContainText("لم تُرسل الدعوة");
  await expect(rec.locator("[data-invite]")).toHaveCount(0);
  await blockLead(false);
  await ready.locator('button:has-text("إرسال الدعوة")').click();
  await expect(rec.locator('[data-invite="OPEN"]')).toContainText(`Lead ${id}`);
  await expect(ready).toHaveCount(0);
  await waitForMail(rec, mail("c0"), /اختر موعد مقابلتك/);

  // دعوة يدوية بتفاصيل الوظيفة قبل رأي المدير: قبوله بعدها لا يجهّز دعوة ثانية
  await rec.goto(`/ar/dashboard/applications/${apps[1]}`);
  await rec.click('button:has-text("طلب رأيه مرة أخرى")');
  await expect(rec.locator("[data-review-status=PENDING]")).toBeVisible();
  const manual = rec.locator("form[data-invite-form]").filter({ visible: true });
  await rec.locator("details", { has: rec.locator("form[data-invite-form]") }).locator("summary").filter({ visible: true }).click();
  await expect(manual.locator("input[name=inviteUrl]")).toHaveValue("https://meet.example.com/room");
  await manual.locator('button:has-text("إرسال الدعوة")').click();
  await expect(rec.locator('[data-invite="OPEN"]')).toContainText(`Lead ${id}`);
  await lead.goto(`/ar/dashboard/applications/${apps[1]}`);
  await lead.click('button:has-text("قبول للمقابلة")');
  // القبول الأول ظاهر في السجل، فاختفاء المعلّق هو ما يثبت حفظ القبول الثاني
  await expect(lead.locator("[data-review-status=PENDING]")).toHaveCount(0);
  await rec.click('button:has-text("إلغاء الدعوة")');
  await expect(rec.locator("[data-invite]").filter({ visible: true })).toHaveCount(0);
  await runAutomationNow(admin);
  await expect(await list("ready")).toHaveCount(0);

  const candidate = candidates[0];
  await candidate.goto("/ar/account");
  const form = candidate.locator("form[data-slots=book]");
  await form.locator("fieldset label").first().click();
  await form.locator("button").click();
  await expect(candidate.locator("[data-interview]")).toContainText("مؤكدة");

  // التقييم المتأخر: تذكير للمقيّم، ثم تنبيه للفريق
  const heldHoursAgo = (hours: number) => sql(`UPDATE "Interview" SET "scheduledAt" = now() - make_interval(hours => $2::int) WHERE "applicationId" = $1`, [apps[0], hours]);
  await heldHoursAgo(80);
  await runAutomationNow(admin);
  await waitForMail(admin, mail("lead"), /تذكير: تقييم مقابلة/);
  const alerts = () => sql(`SELECT "id" FROM "AutomationRun" WHERE "applicationId" = $1 AND "dedupeKey" LIKE '%:alert'`, [apps[0]]);
  await runAutomationNow(admin);
  expect((await alerts()).length).toBe(0);
  await sql(`UPDATE "AutomationRun" SET "finishedAt" = now() - interval '50 hours' WHERE "applicationId" = $1 AND "dedupeKey" LIKE '%:remind'`, [apps[0]]);
  await runAutomationNow(admin);
  await waitForMail(admin, ADMIN.email, new RegExp(`تقييم متأخر: ${names[0]}`));

  // الأهمية ترجّح النتيجة: (5×3 + 1×1) ÷ 4
  await lead.goto(`/ar/dashboard/applications/${apps[0]}`);
  const score = (label: string, value: string) => lead.locator("li[data-interview] label", { hasText: label }).locator("select").selectOption(value);
  await score("المعرفة التقنية", "5");
  await score("التواصل", "1");
  await lead.selectOption("select[name=rating]", "4");
  await lead.selectOption("select[name=recommendation]", "YES");
  await lead.click('button:has-text("حفظ التقييم")');
  await expect(lead.locator("[data-overall]")).toContainText("4 من 5");
  await expect(lead.locator("[data-score-summary] tbody tr").first()).toContainText("الأهمية: 3");
});
