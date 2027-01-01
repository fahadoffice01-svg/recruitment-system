import { unzipSync } from "fflate";
import { expect, test } from "@playwright/test";
import { ADMIN, MAILPIT, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp, waitForMail } from "./helpers";

test("the hiring team and the applicant exchange messages inside the application", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  const { jobId, slug } = await createPublishedJob(admin, id);
  const apply = (who: string) => registerAndApply(browser, { slug, name: `${who} ${id}`, email: mail(who), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  const mona = await apply("mona");
  const omar = await apply("omar");
  const appOf = async (who: string) => (await sql(`select a.id from "Application" a join "CandidateProfile" p on p.id=a."profileId" join "User" u on u.id=p."userId" where u.email=$1`, [mail(who)]))[0].id as string;
  const appId = await appOf("mona");
  await createUser(admin, "Recruiter", mail("rec"), "staff-pass-123", "RECRUITER");
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "staff-pass-123");

  // المتقدم لا يبدأ المراسلة
  await mona.goto("/ar/account");
  await expect(mona.locator("[data-messages]")).toHaveCount(0);

  const staffForm = rec.locator("[data-message-form]").filter({ visible: true });
  const open = () => rec.goto(`/ar/dashboard/applications/${appId}`);
  await open();
  const version = async () => (await sql(`select "updatedAt" from "Application" where id=$1`, [appId]))[0].updatedAt.getTime();
  const before = await version();
  await staffForm.locator("textarea").fill("هل يناسبك الدوام <b>المسائي</b>؟\n\nشكرًا لك {{link}}");
  await staffForm.locator("button[type=submit]").click();
  await expect(rec.locator("[data-message=team]").filter({ visible: true })).toContainText("الدوام <b>المسائي</b>");
  await expect(staffForm.locator("textarea")).toHaveValue("");
  // مسودة كُتبت بعد الإرسال لا تضيع بالذهاب إلى صفحة أخرى والعودة
  await staffForm.locator("textarea").fill("مسودة");
  await rec.locator("nav").getByRole("link", { name: "المقابلات", exact: true }).filter({ visible: true }).first().click();
  await rec.waitForURL(/\/interviews/);
  await rec.goBack();
  await expect(staffForm.locator("textarea")).toHaveValue("مسودة");
  const sent = await waitForMail(rec, mail("mona"), /رسالة من فريق التوظيف/);
  const text = ((await (await rec.request.get(`${MAILPIT}/api/v1/message/${sent.ID}`)).json()) as { Text: string; HTML: string });
  expect(text.Text).toContain("شكرًا لك {{link}}");
  expect(text.HTML).toContain("&lt;b&gt;");

  // الرد من الحساب، وتنبيه واحد حتى يُجاب
  await mona.goto("/ar/account");
  const box = mona.locator("[data-messages]").filter({ visible: true });
  await expect(box).toContainText("فريق التوظيف");
  await expect(box).not.toContainText("Recruiter");
  const reply = async (body: string) => {
    await box.locator("textarea").fill(body);
    await box.locator("button").click();
    await expect(box.locator("[data-message=candidate]").filter({ hasText: body })).toBeVisible();
  };
  await reply("نعم يناسبني");
  await reply("وأستطيع البدء فورًا");
  const alert = await waitForMail(rec, mail("rec"), /رد من mona/);
  expect(((await (await rec.request.get(`${MAILPIT}/api/v1/message/${alert.ID}`)).json()) as { Text: string }).Text).not.toContain("يناسبني");

  await rec.goto("/ar/dashboard");
  await expect(rec.locator("[data-queue=messages]").filter({ visible: true })).toBeVisible();
  await rec.goto(`/ar/dashboard/candidates?queue=messages&job=${jobId}`);
  await expect(rec.locator("tbody tr").filter({ visible: true })).toHaveCount(1);

  // ما وصل بعد فتح الصفحة يبقى منتظرًا
  await open();
  const waiting = rec.locator("[data-message-waiting]").filter({ visible: true });
  await expect(waiting).toBeVisible();
  await reply("سؤال أخير: أين المقر؟");
  await staffForm.locator("textarea").fill("ممتاز");
  await staffForm.locator("button[type=submit]").click();
  await expect(rec.locator("[data-message=candidate]").filter({ visible: true })).toHaveCount(3);
  await expect(waiting).toBeVisible();
  await rec.getByRole("button", { name: "لا تحتاج ردًا" }).filter({ visible: true }).click();
  await expect(waiting).toHaveCount(0);
  expect(await sql(`select count(*)::int n from "Message" where "applicationId"=$1 and "fromCandidate" and "handledAt" is null`, [appId])).toEqual([{ n: 0 }]);
  const alerts = (await (await rec.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${mail("rec")}" subject:"رد من"`)}`)).json()) as { messages: unknown[] };
  expect(alerts.messages).toHaveLength(1);
  // المراسلة لا تغيّر نسخة الطلب، فلا تُبطل نموذجًا مفتوحًا
  expect(await version()).toBe(before);

  // رسالة جماعية، ولا تُعد ردًا على من ينتظر
  await reply("تذكير");
  await rec.goto(`/ar/dashboard/candidates?job=${jobId}`);
  await rec.locator("input[data-select-all]").filter({ visible: true }).check();
  const bar = rec.locator("[data-bulk-bar]").filter({ visible: true });
  await bar.locator("select[name=operation]").selectOption("message");
  await bar.locator("textarea[name=message]").fill(`تأجلت المقابلات ${id}`);
  rec.once("dialog", (d) => d.accept());
  await bar.locator("button[type=submit]").click();
  await expect(rec.getByText("تم التنفيذ على 2.").filter({ visible: true })).toBeVisible();
  await waitForMail(rec, mail("omar"), /رسالة من فريق التوظيف/);
  await open();
  await expect(waiting).toBeVisible();

  // متقدم لا يكتب في طلب غيره
  await omar.goto("/ar/account");
  const other = omar.locator("[data-message-form]").filter({ visible: true });
  await other.locator("input[name=applicationId]").evaluate((el: HTMLInputElement, value) => { el.value = value; }, appId);
  await other.locator("textarea").fill("intruder");
  await other.locator("button").click();
  await expect(other.getByRole("alert")).toBeVisible();
  expect(await sql(`select count(*)::int n from "Message" where body='intruder'`, [])).toEqual([{ n: 0 }]);

  // بعد الإغلاق تُقرأ ولا يُكتب فيها، ولو بقيت الصفحة مفتوحة
  await mona.goto("/ar/account");
  await sql(`update "Application" set status='REJECTED', "closedAt"=now() where id=$1`, [appId]);
  await box.locator("textarea").fill("late");
  await box.locator("button").click();
  await expect(box.getByRole("alert")).toContainText("لم يعد مفتوحًا");
  await mona.reload();
  await expect(box).toContainText("انتهت المراسلة");
  await expect(box.locator("textarea")).toHaveCount(0);
  await open();
  await expect(rec.locator("[data-message=team]").filter({ visible: true }).first()).toBeVisible();
  await expect(staffForm).toHaveCount(0);

  // النسخة التي يصدّرها المتقدم تشملها
  const zip = unzipSync(await (await mona.request.get("/api/account/export")).body());
  const data = JSON.parse(new TextDecoder().decode(zip["data.json"])) as { applications: { messages: { body: string }[] }[] };
  expect(data.applications[0].messages).toHaveLength(7);
  expect(new TextDecoder().decode(zip["index.html"])).toContain("وأستطيع البدء فورًا");
});
