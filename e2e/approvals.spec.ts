import { expect, test } from "@playwright/test";
import { ADMIN, MAILPIT, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, stamp, waitForMail } from "./helpers";

test("approvals are emailed, interviews are edited in place and only a sent offer allows a manual hire", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Manager ${id}`, mail("mgr"), "manager-pass-1", "HR_MANAGER");
  await createUser(admin, `Recruiter ${id}`, mail("rec"), "recruiter-pass-1", "RECRUITER");
  await createUser(admin, `Viewer-A ${id}`, mail("iva"), "interviewer-pass-1", "INTERVIEWER");
  await createUser(admin, `Viewer-B ${id}`, mail("ivb"), "interviewer-pass-1", "INTERVIEWER");
  const mgr = await newPage(browser);
  const rec = await newPage(browser);
  await login(mgr, mail("mgr"), "manager-pass-1");
  await login(rec, mail("rec"), "recruiter-pass-1");

  // الوظيفة: الأخصائي يرسل والمدير يتلقى بريدًا ثم يعتمد
  const jobId = await createDraftJob(rec, id);
  await rec.click('button:has-text("إرسال للاعتماد")');
  await waitForMail(mgr, mail("mgr"), /وظيفة تنتظر اعتمادك/);
  await mgr.goto(`/ar/dashboard/jobs/${jobId}`);
  const slug = await approveJob(mgr);

  const name = `ريم ${id}`;
  const cand = await registerAndApply(browser, { slug, name, email: mail("cand"), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });

  // لا تعيين بلا عرض: لا من القائمة ولا بالسحب، لا للأخصائي ولا للمدير
  const board = `/ar/dashboard/jobs/${jobId}/pipeline`;
  const hiredColumn = (p: typeof rec) => p.locator("section[data-stage]", { has: p.locator("h2", { hasText: "تعيين" }) });
  // العمود الأخير خارج الشاشة، فنرسل حدث الإفلات مباشرة
  const dropOn = async (p: typeof rec, card: string, target: ReturnType<typeof hiredColumn>) => {
    const data = await p.evaluateHandle(() => new DataTransfer());
    await p.locator("li[data-card]", { hasText: card }).dispatchEvent("dragstart", { dataTransfer: data });
    await target.dispatchEvent("drop", { dataTransfer: data });
  };
  for (const [page, message] of [[rec, "يسجّله من يعتمد العروض"], [mgr, "قبل اعتماد عرض"]] as const) {
    await page.goto(board);
    const card = page.locator("li[data-card]", { hasText: name });
    await expect(card.locator("option", { hasText: "تعيين" })).toBeDisabled();
    // السحب قبل اكتمال تحميل الصفحة لا يُلتقط، فنعيده حتى تظهر الرسالة
    await expect(async () => {
      await dropOn(page, name, hiredColumn(page));
      await expect(page.locator("p[role=alert]", { hasText: message })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await expect(hiredColumn(page).locator("li[data-card]")).toHaveCount(0);
  }
  const appId = (await rec.locator("li[data-card]", { hasText: name }).getAttribute("data-card"))!;

  // المقابلة: جدولة وتأكيد، ثم تعديل الموعد وتبديل المقيّم
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  await rec.goto(`/ar/dashboard/applications/${appId}`);
  await rec.fill("input[name=scheduledAt]", `${day(3)}T10:00`);
  await rec.fill("input[name=location]", "المكتب الرئيسي");
  await rec.check(`label:has-text("Viewer-A ${id}") input[name=interviewerIds]`);
  await rec.click('button:has-text("جدولة المقابلة")');
  const interview = rec.locator("li[data-interview]").first();
  await expect(interview).toContainText("10:00");
  await cand.goto("/ar/account");
  await cand.click('button:has-text("تأكيد الحضور")');
  await expect(cand.getByText("مؤكدة")).toBeVisible();

  // نموذج فُتح قبل رد المتقدم لا يكتب فوقه
  await interview.locator("summary").click();
  await interview.locator("input[name=location]").fill("مكان قديم");
  await interview.locator('button:has-text("حفظ التعديل")').click();
  await expect(interview.locator("[role=alert]")).toContainText("تغيّرت المقابلة");

  await rec.reload();
  await interview.locator("summary").click();
  await expect(interview.locator("input[name=location]")).toHaveValue("المكتب الرئيسي");
  await interview.locator("input[name=scheduledAt]").fill(`${day(4)}T13:30`);
  await interview.locator(`label:has-text("Viewer-A ${id}") input`).uncheck();
  await interview.locator(`label:has-text("Viewer-B ${id}") input`).check();
  await interview.locator('button:has-text("حفظ التعديل")').click();
  await expect(interview).toContainText("1:30");
  await expect(interview).toContainText("مجدولة");
  await expect(rec.locator("li[data-interview]")).toHaveCount(1);
  const interviewId = await interview.getAttribute("data-interview");
  await waitForMail(rec, mail("cand"), /تعديل موعد المقابلة/);
  await waitForMail(rec, mail("ivb"), /دعوة لمقابلة/);
  const cancelled = await waitForMail(rec, mail("iva"), /إلغاء موعد المقابلة/);
  const message = await (await rec.request.get(`${MAILPIT}/api/v1/message/${cancelled.ID}`)).json();
  const ics = await (await rec.request.get(`${MAILPIT}/api/v1/message/${cancelled.ID}/part/${message.Attachments[0].PartID}`)).text();
  expect(ics).toContain("METHOD:CANCEL");
  const current = await (await rec.request.get(`/api/interviews/${interviewId}/ics`)).text();
  expect(current).toContain(`DTSTART:${day(4).replace(/-/g, "")}T103000Z`);
  expect(current).toContain("STATUS:CONFIRMED");
  expect(ics).toContain(`DTSTART:${day(3).replace(/-/g, "")}T070000Z`);
  expect(ics).not.toContain("LOCATION");
  await cand.reload();
  await expect(cand.locator('button:has-text("تأكيد الحضور")')).toBeVisible();

  // المتقدم لا يؤكد موعدًا تغيّر بعد فتح صفحته
  await interview.locator("summary").click();
  await interview.locator("input[name=scheduledAt]").fill(`${day(5)}T11:00`);
  await interview.locator('button:has-text("حفظ التعديل")').click();
  await expect(interview).toContainText("11:00");
  await cand.click('button:has-text("تأكيد الحضور")');
  await expect(cand.locator("[data-interview] [role=alert]")).toContainText("تغيّر موعد المقابلة");
  await expect(cand.locator("[data-interview]")).toContainText("11:00");
  await expect(cand.getByText("مؤكدة")).toHaveCount(0);

  // العرض: بريد للمدير بلا راتب، ثم إرسال وتعيين يدوي
  await rec.fill("input[name=salary]", "19750");
  await rec.click('button:has-text("حفظ مسودة العرض")');
  const offer = await waitForMail(mgr, mail("mgr"), /عرض وظيفي ينتظر اعتمادك/);
  const body = JSON.stringify(await (await mgr.request.get(`${MAILPIT}/api/v1/message/${offer.ID}`)).json());
  expect(body).not.toMatch(/19[,٬]?750/);
  await mgr.goto(`/ar/dashboard/applications/${appId}`);
  // الأخصائي يغيّر الراتب بعد أن فتح المدير الصفحة: الإرسال يتوقف وتظهر الشروط الجديدة
  await rec.fill("input[name=salary]", "21500");
  await rec.click('button:has-text("حفظ مسودة العرض")');
  await expect(rec.getByText("21,500")).toBeVisible();
  await mgr.click('button:has-text("اعتماد العرض وإرساله")');
  await expect(mgr.locator("[role=alert]", { hasText: "تغيّر العرض" })).toBeVisible();
  await expect(mgr.getByText("21,500")).toBeVisible();
  await mgr.click('button:has-text("اعتماد العرض وإرساله")');
  await expect(mgr.getByText("أُرسل للمتقدم")).toBeVisible();

  await rec.goto(board);
  await expect(rec.locator("li[data-card]", { hasText: name }).locator("option", { hasText: "تعيين" })).toBeDisabled();
  await mgr.goto(board);
  mgr.on("dialog", (d) => d.accept());
  const hire = () => mgr.locator("li[data-card]", { hasText: name }).locator("select").selectOption({ label: "تعيين" });
  // الخادم يرفض أيضًا: صفحة قديمة لمدير سُحبت صلاحيته
  const setRole = async (role: string) => {
    await admin.goto("/ar/dashboard/users");
    const row = admin.locator("tr", { hasText: mail("mgr") });
    await row.locator("select[name=role]").selectOption(role);
    await row.locator('button:has-text("حفظ")').click();
    await admin.waitForLoadState("networkidle");
    await admin.reload();
    await expect(row.locator("select[name=role]")).toHaveValue(role);
  };
  await setRole("RECRUITER");
  await hire();
  await expect(mgr.locator("p[role=alert]", { hasText: "يسجّله من يعتمد العروض" })).toBeVisible();
  await setRole("HR_MANAGER");
  await mgr.goto(board);
  await hire();
  await expect(hiredColumn(mgr).locator("li[data-card]", { hasText: name })).toBeVisible();
  await expect(mgr.locator("[aria-busy=true]")).toHaveCount(0);
  await cand.reload();
  await expect(cand.getByText("قبله المتقدم")).toBeVisible();
});
