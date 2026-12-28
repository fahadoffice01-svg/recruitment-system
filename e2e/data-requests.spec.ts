import { expect, test } from "@playwright/test";
import { ADMIN, MAILPIT, createUser, login, newPage, sql, stamp, waitForMail } from "./helpers";

test("data subject requests: deadline, reply, extension, outside requests and account deletion", async ({ browser }) => {
  test.setTimeout(200_000);
  const id = stamp();
  const email = `dsr-${id}@example.com`;
  const page = "/ar/dashboard/data-requests";
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);

  const cand = await newPage(browser);
  cand.on("dialog", (d) => d.accept());
  await cand.goto("/ar/register");
  await cand.fill("input[name=name]", `سارة ${id}`);
  await cand.fill("input[name=email]", email);
  await cand.fill("input[name=password]", "candidate-pass-1");
  await cand.check("input[name=consent]");
  await cand.click("button[type=submit]");
  await cand.waitForURL(/\/account/);

  const mine = cand.locator("#data-requests").filter({ visible: true });
  const submit = async (type: string, details: string) => {
    await mine.locator("select[name=type]").selectOption(type);
    await mine.locator("textarea[name=details]").fill(details);
    await mine.getByRole("button", { name: "إرسال الطلب" }).click();
    await expect(mine.getByText(details)).toBeVisible();
    return (await sql(`select id, number, extract(epoch from "dueAt" - "receivedAt")/86400 days, "verifiedAt" is not null verified from "DataRequest" where details=$1`, [details]))[0] as { id: string; number: number; days: string; verified: boolean };
  };
  await cand.goto("/ar/account/profile");
  const first = await submit("ACCESS", `أريد الملاحظات الداخلية ${id}`);
  expect(Number(first.days)).toBeGreaterThanOrEqual(30);
  expect(Number(first.days)).toBeLessThan(31);
  expect(first.verified).toBe(true);
  const second = await submit("OBJECTION", `أعترض على الاستخدام ${id}`);

  // بريد التنبيه بلا اسم ولا نص
  const notice = await waitForMail(admin, ADMIN.email, new RegExp(`رقم ${first.number}$`));
  const body = async (message: { ID: string }) => ((await (await admin.request.get(`${MAILPIT}/api/v1/message/${message.ID}`)).json()) as { Text: string }).Text;
  expect(await body(notice)).not.toContain(id);

  // لا يفتحه إلا مدير النظام
  await createUser(admin, `مدير ${id}`, `dsr-hr-${id}@example.com`, "manager-pass-1", "HR_MANAGER");
  const hr = await newPage(browser);
  await login(hr, `dsr-hr-${id}@example.com`, "manager-pass-1");
  await hr.goto(page);
  await hr.waitForURL(/\/ar\/dashboard$/);

  // تمديد مرة واحدة بسبب يصل إلى صاحبه
  const card = (number: number) => admin.locator(`[data-request="${number}"]`).filter({ visible: true });
  const show = async (number: number) => {
    await admin.goto(page);
    await card(number).locator("summary").first().click();
  };
  await show(first.number);
  await card(first.number).locator("[data-extend] summary").click();
  await card(first.number).locator("[data-extend] input[name=days]").fill("10");
  await card(first.number).locator("[data-extend] textarea").fill(`نراجع سجلات كثيرة ${id}`);
  await card(first.number).locator("[data-extend] button[type=submit]").click();
  await expect(card(first.number).locator("[data-extend]")).toHaveCount(0);
  const extended = await waitForMail(admin, email, new RegExp(`مددنا مهلة الرد على طلبك رقم ${first.number}`));
  expect(await body(extended)).toContain(`نراجع سجلات كثيرة ${id}`);

  // من ردّ من صفحة قديمة يُرفض
  const stale = await admin.context().newPage();
  await stale.goto(page);
  await stale.locator(`[data-request="${first.number}"] summary`).first().click();
  const reply = `هذه ملخصات الملاحظات ${id}`;
  await card(first.number).locator("[data-close] textarea").fill(reply);
  await card(first.number).locator("[data-close] button[type=submit]").click();
  await expect(card(first.number).locator("[data-close]")).toHaveCount(0);
  await stale.locator(`[data-request="${first.number}"] [data-close] textarea`).fill("رد آخر مختلف تمامًا");
  await stale.locator(`[data-request="${first.number}"] [data-close] button[type=submit]`).click();
  await expect(stale.locator(`[data-request="${first.number}"] [data-close]`)).toHaveCount(0);
  await expect.poll(async () => (await sql(`select reply from "DataRequest" where id=$1`, [first.id]))[0].reply).toBe(reply);
  const closed = await waitForMail(admin, email, new RegExp(`ردنا على طلبك رقم ${first.number}`));
  expect(await body(closed)).not.toContain(reply);
  await cand.goto("/ar/account/profile");
  await expect(mine.getByText(reply)).toBeVisible();

  // طلب شفهي: المهلة من يوم وصوله، ولا يُنفذ قبل التحقق من الهوية
  await admin.goto(page);
  const form = admin.locator("form", { has: admin.locator("input[name=requester]") }).filter({ visible: true });
  const arrived = new Date(Date.now() - 27 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  await form.locator("select[name=type]").selectOption("DELETION");
  await form.locator("select[name=channel]").selectOption("PHONE");
  await form.locator("input[name=received]").fill(arrived);
  await form.locator("input[name=requester]").fill(`خالد ${id}، 0500000000`);
  await form.locator("textarea[name=details]").fill(`طلب حذف بالهاتف ${id}`);
  await form.locator("button[type=submit]").click();
  await expect(form.getByText("سُجل الطلب.")).toBeVisible();
  const [outside] = await sql(`select id, number, "dueAt" - now() < interval '5 days' soon from "DataRequest" where requester like $1`, [`خالد ${id}%`]);
  expect(outside.soon).toBe(true);
  await show(outside.number);
  const close = card(outside.number).locator("[data-close]");
  await close.locator("textarea").fill("حذفنا ما لدينا من بياناتك.");
  await close.locator("button[type=submit]").click();
  await expect(close.getByText("تحقق من هوية صاحب الطلب")).toBeVisible();
  await card(outside.number).locator("[data-verify] button").click();
  await expect(card(outside.number).locator("[data-verify]")).toHaveCount(0);
  // ما كُتب في الرد باقٍ
  await expect(close.locator("textarea")).toHaveValue("حذفنا ما لدينا من بياناتك.");
  await close.locator("button[type=submit]").click();
  await expect(close).toHaveCount(0);
  await sql(`update "DataRequest" set "mailFailedAt"=now() where id=$1`, [outside.id]);
  await show(outside.number);
  await expect(card(outside.number).getByText("لم يُرسل بريد إلى صاحب الطلب")).toBeVisible();
  admin.on("dialog", (d) => d.accept());
  await card(outside.number).getByRole("button", { name: "محو النص وبيانات صاحبه" }).click();
  await expect(card(outside.number).getByText("مُحي النص وبيانات صاحبه")).toBeVisible();
  expect((await sql(`select requester, details, reply, outcome from "DataRequest" where id=$1`, [outside.id]))[0]).toEqual({ requester: null, details: null, reply: null, outcome: "DONE" });

  // حذف الحساب يبقي السجل بلا نص ولا صاحب
  await cand.fill("input[name=confirm]", email);
  await cand.getByRole("button", { name: /حذف/ }).last().click();
  await cand.waitForURL(/\/ar\/?$/);
  const rows = await sql(`select id, "profileId", details, reply, "extensionReason", outcome, "clearedAt" is not null cleared from "DataRequest" where id = any($1) order by number`, [[first.id, second.id]]);
  const empty = { profileId: null, details: null, reply: null, extensionReason: null, cleared: true };
  expect(rows).toEqual([{ id: first.id, ...empty, outcome: "DONE" }, { id: second.id, ...empty, outcome: "ACCOUNT_DELETED" }]);
  await admin.goto(page);
  await expect(card(second.number)).toContainText("حُذف الحساب");
});
