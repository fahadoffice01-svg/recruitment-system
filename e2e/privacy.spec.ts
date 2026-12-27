import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { expect, test } from "@playwright/test";
import { ADMIN, createPublishedJob, login, newPage, registerAndApply, sql, stamp } from "./helpers";

test("privacy notice versions, recorded consent and the applicant's own data copy", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);
  const { slug } = await createPublishedJob(admin, id);

  // الموافقة تشير إلى إشعار يمكن قراءته قبلها
  const guest = await newPage(browser);
  await guest.goto("/ar/register");
  await expect(guest.locator('label a[href^="/ar/privacy?version="]')).toBeVisible();
  await guest.goto("/ar/privacy");
  await expect(guest.getByRole("heading", { name: "حقوقك" })).toBeVisible();
  await guest.goto("/en/privacy");
  await expect(guest.getByRole("heading", { name: "Your rights" })).toBeVisible();
  expect((await guest.request.get("/api/account/export")).status()).toBe(401);

  const email = `privacy-${id}@example.com`;
  const cand = await registerAndApply(browser, { slug, name: `سارة ${id}`, email, resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: "4" });
  const [application] = await sql(`select a.id from "Application" a join "CandidateProfile" p on p.id=a."profileId" join "User" u on u.id=p."userId" where u.email=$1`, [email]);
  await sql(`insert into "Note" (id,"applicationId","authorId",body) select $1,$2,id,$3 from "User" where email=$4`, [`note-${id}`, application.id, `سر داخلي ${id}`, ADMIN.email]);
  const events = async () => (await sql(`select c.event, n.number from "PrivacyConsent" c join "PrivacyNotice" n on n.id=c."noticeId" join "CandidateProfile" p on p.id=c."profileId" join "User" u on u.id=p."userId" where u.email=$1 order by c."createdAt"`, [email])) as { event: string; number: number }[];
  expect((await events()).map((e) => e.event)).toEqual(["REGISTERED", "APPLIED"]);
  await expect(cand.locator("[data-notice]")).toHaveCount(0);

  // نسخة البيانات: ملفاته كما رفعها، وبلا ما كتبه الموظفون
  await cand.goto("/ar/account/profile");
  const [download] = await Promise.all([cand.waitForEvent("download"), cand.click('a:has-text("تنزيل نسخة من بياناتي")')]);
  const zip = unzipSync(readFileSync((await download.path())!));
  expect(Buffer.from(zip["resumes/1-sample-cv.pdf"]).equals(readFileSync("tests/fixtures/sample-cv.pdf"))).toBe(true);
  const [json, html] = ["data.json", "index.html"].map((f) => new TextDecoder().decode(zip[f]));
  const data = JSON.parse(json);
  expect(data.account.email).toBe(email);
  expect(data.applications).toHaveLength(1);
  expect(data.applications[0].answers.map((a: { answer: string }) => a.answer)).toEqual(["yes", "4"]);
  expect(html).toContain("كم سنة خبرتك في Kubernetes؟");
  for (const text of [json, html]) expect(text).not.toMatch(new RegExp(`سر داخلي|${ADMIN.email}|score|storageKey|passed`));
  expect((await admin.request.get("/api/account/export")).status()).toBe(404);

  // نشر نسخة جديدة: السابقة تبقى كما هي، ومن نشر من صفحة قديمة يُرفض
  const settings = "/ar/dashboard/settings/privacy";
  const stale = await admin.context().newPage();
  await admin.goto(settings);
  await stale.goto(settings);
  const old = await admin.locator("textarea[name=bodyAr]").inputValue();
  await admin.locator("textarea[name=bodyAr]").fill(`${old}\n\nسطر جديد ${id}`);
  await admin.fill("input[name=contact]", "privacy@example.com");
  await admin.click('button:has-text("نشر نسخة جديدة")');
  await expect(admin.getByText("نُشرت النسخة الجديدة.")).toBeVisible();
  await expect(admin.locator("[data-draft]")).toHaveCount(0);
  await stale.fill("input[name=contact]", "other@example.com");
  await stale.click('button:has-text("نشر نسخة جديدة")');
  await expect(stale.getByText("نُشرت نسخة أحدث")).toBeVisible();
  await guest.goto("/ar/privacy");
  await expect(guest.getByText(`سطر جديد ${id}`)).toBeVisible();
  const [{ number }] = await events();
  await guest.goto(`/ar/privacy?version=${number}`);
  await expect(guest.getByText("هذه نسخة سابقة.")).toBeVisible();
  await expect(guest.getByText(`سطر جديد ${id}`).filter({ visible: true })).toHaveCount(0);

  // المتقدم الحالي يُبلَّغ مرة، ويُضاف اطلاعه دون تغيير موافقته
  await cand.goto("/ar/account");
  await cand.locator("[data-notice]").getByRole("button", { name: "اطلعت عليه" }).click();
  await expect(cand.locator("[data-notice]")).toHaveCount(0);
  const after = await events();
  expect(after.map((e) => e.event)).toEqual(["REGISTERED", "APPLIED", "ACKNOWLEDGED"]);
  expect(after[2].number).toBeGreaterThan(after[1].number);
  await cand.goto("/ar/account/profile");
  await cand.click("summary:has-text(\"سجل الموافقات\")");
  await expect(cand.locator("[data-consents] li")).toHaveCount(3);

  // حد التنزيل
  let limited = "";
  for (let i = 0; i < 6 && !limited; i++) {
    const res = await cand.request.get("/api/account/export", { maxRedirects: 0 });
    if (res.status() === 303) limited = res.headers().location;
  }
  expect(limited).toContain("export=limit");
  await cand.goto(limited);
  await expect(cand.getByText("وصلت إلى حد التنزيل")).toBeVisible();
});
