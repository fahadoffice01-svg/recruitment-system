import { expect, test } from "@playwright/test";
import { ADMIN, MAILPIT, createUser, login, newPage, sql, stamp, waitForMail } from "./helpers";

test("undelivered mail is shown to the administrator, who sends it again or dismisses it", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  for (const who of ["late", "gone", "skip"]) await createUser(admin, `${who} ${id}`, mail(who), "staff-pass-1", "RECRUITER");
  // رسالة عادية، ورسالة عن مقابلة لم تعد موجودة، ورسالة سيتجاهلها
  const fail = async (who: string, extra: object = {}) => {
    const [user] = await sql(`select id from "User" where email=$1`, [mail(who)]);
    const data = { event: "application.new", userId: user.id, vars: { candidate: `مرشح ${id}`, job: `وظيفة ${id}`, link: "http://localhost:3000/ar" }, ...extra };
    await sql(`insert into "EmailFailure" (id,"userId",event,data,reason,"queuedAt") values ($1,$2,$3,$4,'connection',now())`, [`${who}-${id}`, user.id, data.event, JSON.stringify(data)]);
  };
  await fail("late");
  await fail("gone", { event: "interview.scheduled", interviewId: "missing" });
  await fail("skip");

  await admin.goto("/ar/dashboard");
  await admin.locator("[data-system-alert]").getByRole("link").click();
  await admin.waitForURL(/dashboard\/system/);
  const row = (who: string) => admin.locator(`[data-failure="${who}-${id}"]`);
  await expect(row("late")).toContainText("تنبيه بطلب جديد");
  await expect(row("late")).toContainText(mail("late"));
  await expect(row("late")).toContainText("خادم البريد لا يستجيب");

  await row("skip").getByRole("button", { name: "تجاهل" }).click();
  await expect(row("skip")).toHaveCount(0);
  await row("gone").getByRole("button", { name: "أعد الإرسال" }).click();
  await expect(row("gone")).toHaveCount(0);
  await row("late").getByRole("button", { name: "أعد الإرسال" }).click();
  await expect(row("late")).toHaveCount(0);
  await waitForMail(admin, mail("late"), /طلب جديد/);
  // رسالة المقابلة سبقتها في الأولوية، ولم تُرسل لأن موعدها لم يعد قائمًا
  const inbox = await (await admin.request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${mail("gone")}`)}`)).json();
  expect(inbox.messages).toEqual([]);

  await admin.locator("[data-test-mail] button").click();
  await expect(admin.getByText("قبل خادم البريد الرسالة")).toBeVisible();
  await expect(admin.locator('[data-check="mail"]')).toHaveAttribute("data-state", "ok");
  await expect(admin.locator('[data-check="storage"]')).toHaveAttribute("data-state", "ok");
  // المهام التلقائية تسجل نفسها كل دقيقة
  await expect(async () => {
    const health = await admin.request.get("/api/health?all");
    expect(await health.json()).toMatchObject({ database: "ok", mail: "ok", worker: "ok" });
  }).toPass({ timeout: 75_000 });

  // لمدير النظام وحده
  const recruiter = await newPage(browser);
  await login(recruiter, mail("late"), "staff-pass-1");
  await expect(recruiter.locator("[data-system-alert]")).toHaveCount(0);
  await recruiter.goto("/ar/dashboard/system");
  await expect(recruiter.locator("[data-check]")).toHaveCount(0);
});
