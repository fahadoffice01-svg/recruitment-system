import { expect, test, type Page } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, sql, stamp, waitForMail } from "./helpers";

test("candidates pick a shared interview time, nobody is double-booked and conflicts are flagged", async ({ browser }) => {
  test.setTimeout(300_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Nora ${id}`, mail("nora"), "staff-pass-1", "INTERVIEWER");
  await createUser(admin, `Omar ${id}`, mail("omar"), "staff-pass-1", "INTERVIEWER");
  const jobId = await createDraftJob(admin, id);
  const slug = await approveJob(admin);
  const candidates: Page[] = [];
  for (const n of [0, 1]) {
    candidates.push(await registerAndApply(browser, { slug, name: `Candidate${n} ${id}`, email: mail(`c${n}`), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "5" }));
  }
  await admin.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  const apps: string[] = [];
  for (const n of [0, 1]) apps.push((await admin.locator("li[data-card]", { hasText: `Candidate${n} ${id}` }).getAttribute("data-card"))!);

  // نورة متاحة ساعتين فقط كل يوم عمل، وعمر على أوقات الشركة
  const nora = await newPage(browser);
  await login(nora, mail("nora"), "staff-pass-1");
  await nora.goto("/ar/dashboard/availability");
  const mine = nora.locator('form[data-hours="mine"]');
  await expect(nora.locator('form[data-hours="company"]')).toHaveCount(0);
  await mine.locator("input[name=useCompany]").uncheck();
  // مهلة 24 ساعة تُسقط بعض مواعيد الغد إن جرى الاختبار بين العاشرة والثانية عشرة، فلا تعمل نورة غدًا
  const tomorrow = new Date(Date.now() + (24 + 3) * 3_600_000).getUTCDay();
  for (const d of [0, 1, 2, 3, 4]) {
    await mine.locator(`input[name=day_${d}]`).setChecked(d !== tomorrow);
    await mine.locator(`input[name=start_${d}]`).fill("10:00");
    await mine.locator(`input[name=end_${d}]`).fill("12:00");
  }
  await mine.locator("button").click();
  await expect(mine.getByText("تم الحفظ")).toBeVisible();

  const invite = async (app: string) => {
    await admin.goto(`/ar/dashboard/applications/${app}`);
    const form = admin.locator("form[data-invite-form]");
    await admin.locator("details", { has: form }).locator("summary").click();
    await form.locator("input[name=inviteUrl]").fill("https://meet.example.com/room");
    for (const who of ["Nora", "Omar"]) await form.getByLabel(new RegExp(`${who} ${id}`)).check();
    await form.locator("button").click();
    await expect(admin.locator('[data-invite="OPEN"]')).toContainText("متاح");
  };
  await invite(apps[0]);
  await invite(apps[1]);
  await waitForMail(admin, mail("c0"), /اختر موعد مقابلتك/);

  // المرشحان يفتحان الصفحة نفسها، ويختاران الموعد نفسه في اللحظة نفسها
  const pick = async (page: Page, mode = "book") => {
    const form = page.locator(`form[data-slots=${mode}]`);
    await form.locator("fieldset label").first().click();
    return form.locator("button");
  };
  for (const c of candidates) await c.goto("/ar/account");
  const times = candidates[0].locator("form[data-slots=book] fieldset label");
  await expect(times).toHaveCount(3);
  await expect(candidates[0].getByText(`Nora ${id}`)).toHaveCount(0);
  const buttons = [await pick(candidates[0]), await pick(candidates[1])];
  await Promise.all(buttons.map((b) => b.click()));
  const booked = (c: Page) => c.locator("[data-interview]").count();
  await expect.poll(async () => (await booked(candidates[0])) + (await booked(candidates[1]))).toBe(1);
  const winner = (await booked(candidates[0])) === 1 ? 0 : 1;
  const loser = 1 - winner;
  await expect(candidates[loser].getByText("لم يعد هذا الموعد متاحًا")).toBeVisible();
  await (await pick(candidates[loser])).click();
  await expect(candidates[loser].locator("[data-interview]")).toContainText("مؤكدة");
  const invitation = await waitForMail(admin, mail("nora"), /دعوة لمقابلة/);
  expect(invitation.Attachments).toBe(1);

  // تغيير الموعد بنفسه مرة واحدة. المقابلة قد تكون بعد يوم بقليل فقط، فنبعدها أولًا
  await sql(`UPDATE "Interview" SET "scheduledAt" = "scheduledAt" + interval '7 days' WHERE "applicationId" = $1`, [apps[winner]]);
  await candidates[winner].goto("/ar/account");
  await candidates[winner].getByText("تغيير الموعد بنفسك").click();
  await (await pick(candidates[winner], "change")).click();
  await waitForMail(admin, mail(`c${winner}`), /تعديل موعد المقابلة/);
  await expect(candidates[winner].locator("form[data-slots=change]")).toHaveCount(0);
  await expect(candidates[winner].locator("[data-interview]")).toHaveCount(1);

  // جدولة يدوية في وقت انشغال: تنبيه باسم المقيّم، ثم حفظ بعد إقرار الأخصائي
  const local = (days: number, time: string) => `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${time}`;
  await nora.goto("/ar/dashboard/availability");
  const busy = nora.locator("form[data-busy-form]");
  await busy.locator("input[name=startsAt]").fill(local(20, "08:00"));
  await busy.locator("input[name=endsAt]").fill(local(20, "18:00"));
  await busy.locator("input[name=note]").fill("موعد شخصي");
  await busy.locator("button").click();
  await expect(nora.locator("[data-busy]")).toContainText("موعد شخصي");
  await admin.goto(`/ar/dashboard/applications/${apps[0]}`);
  const manual = admin.locator("form", { has: admin.locator("input[name=scheduledAt]:not([value])") }).last();
  await manual.locator("input[name=scheduledAt]").fill(local(20, "10:00"));
  await manual.locator("input[name=location]").fill("المكتب");
  await manual.getByLabel(new RegExp(`Nora ${id}`)).check();
  await manual.locator('button:has-text("جدولة")').click();
  await expect(manual.locator("[data-conflict]")).toContainText(`Nora ${id}`);
  await expect(manual.locator("[data-conflict]")).not.toContainText("موعد شخصي");
  await manual.locator("input[name=allowConflict]").check();
  // الإقرار يخص الموعد المعروض وحده
  await manual.locator("input[name=scheduledAt]").fill(local(20, "11:00"));
  await manual.locator('button:has-text("جدولة")').click();
  await expect(manual.locator("input[name=allowConflict]")).not.toBeChecked();
  await expect(manual.locator("[role=status]")).toHaveCount(0);
  await manual.locator("input[name=allowConflict]").check();
  await manual.locator('button:has-text("جدولة")').click();
  await expect(manual.locator("[role=status]")).toBeVisible();
});
