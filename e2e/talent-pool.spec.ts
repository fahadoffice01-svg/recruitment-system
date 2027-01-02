import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, MAILPIT, createPublishedJob, createUser, login, newPage, registerAndApply, sql, stamp, waitForMail } from "./helpers";

test("optional talent pool consent, search, invitation and leaving", async ({ browser }) => {
  test.setTimeout(270_000);
  const id = stamp();
  const mail = (name: string) => `${name}-${id}@example.com`;
  const admin = await newPage(browser);
  admin.on("dialog", (d) => d.accept());
  await login(admin, ADMIN.email, ADMIN.password);
  const card = admin.locator('[data-company="company_default"]').filter({ visible: true });
  await admin.goto("/ar/dashboard/companies");
  await card.locator("summary").click();
  await card.locator("select[name=talentPoolMonths]").selectOption("12");
  await card.getByRole("button", { name: "حفظ" }).click();
  await expect.poll(async () => (await sql(`select "talentPoolMonths" m from "Company" where id='company_default'`, []))[0].m).toBe(12);

  const first = await createPublishedJob(admin, `${id}1`);
  const second = await createPublishedJob(admin, `${id}2`);
  const third = await createPublishedJob(admin, `${id}3`);
  const profileOf = async (email: string) => (await sql(`select p.id from "CandidateProfile" p join "User" u on u.id=p."userId" where u.email=$1`, [email]))[0].id as string;
  const consents = async (profile: string) => sql(`select "companyId", source, "endReason", text, extract(day from "expiresAt" - "createdAt")::int days from "TalentConsent" where "profileId"=$1 order by "createdAt"`, [profile]);

  // من لم يضع علامة لا يدخل، وطلبه يُقبل كما هو
  const apply = { slug: first.slug, resume: "tests/fixtures/sample-cv.pdf", resident: "yes" as const, years: "4" };
  await registerAndApply(browser, { ...apply, name: `خالد ${id}`, email: mail("no") });
  const cand = await registerAndApply(browser, { ...apply, name: `سارة ${id}`, email: mail("yes") });
  const [no, yes] = [await profileOf(mail("no")), await profileOf(mail("yes"))];
  expect(await consents(no)).toHaveLength(0);

  // الانضمام من الحساب
  await cand.goto("/ar/account/profile");
  const pool = cand.locator("#talent-pool").filter({ visible: true });
  await expect(pool.locator("input[name=pool]")).not.toBeChecked();
  const target = pool.locator("select[name=poolTarget]");
  if (await target.count()) await target.selectOption("company_default");
  await pool.locator("input[name=pool]").check();
  await pool.getByRole("button", { name: "انضمام" }).click();
  await expect(pool.locator('[data-pool="company_default"]')).toBeVisible();
  const [joined] = await consents(yes);
  expect(joined).toMatchObject({ companyId: "company_default", source: "ACCOUNT", endReason: null });
  expect(joined.days).toBeGreaterThan(360);
  expect(joined.text).toContain("12 شهرًا");

  // الأخصائي يجد من وافق فقط، بلا بريد
  await createUser(admin, `أخصائي ${id}`, mail("rec"), "recruiter-pass-1", "RECRUITER");
  const rec = await newPage(browser);
  await login(rec, mail("rec"), "recruiter-pass-1");
  const row = (page: Page, profile: string) => page.locator(`[data-talent="${profile}"]`).filter({ visible: true });
  await rec.goto(`/ar/dashboard/talent-pool?q=${id}`);
  await expect(row(rec, yes)).toBeVisible();
  await expect(row(rec, no)).toHaveCount(0);
  await expect(row(rec, yes)).not.toContainText("@");
  await expect(row(rec, yes).getByRole("button")).toHaveCount(0);
  await expect.poll(async () => (await sql(`select id from "ActivityLog" where action='talent_pool.viewed' and metadata->'profiles' ? $1`, [yes])).length).toBeGreaterThan(0);

  // دعوة واحدة، ولا طلب باسمه
  await rec.goto(`/ar/dashboard/jobs/${second.jobId}`);
  await rec.getByRole("link", { name: "ابحث في بنك المواهب" }).click();
  await rec.waitForURL(/talent-pool\?job=/);
  await rec.goto(`/ar/dashboard/talent-pool?q=${id}&job=${second.jobId}`);
  const stale = await rec.context().newPage();
  await stale.goto(`/ar/dashboard/talent-pool?q=${id}&job=${third.jobId}`);
  await row(rec, yes).getByRole("button", { name: "دعوة إلى التقديم" }).click();
  await expect(row(rec, yes)).toContainText("دُعي في");
  await row(stale, yes).getByRole("button", { name: "دعوة إلى التقديم" }).click();
  await expect(row(stale, yes)).toContainText("تمكن دعوته بعد");
  expect(await sql(`select "jobId" from "TalentInvite" where "profileId"=$1`, [yes])).toEqual([{ jobId: second.jobId }]);
  expect(await sql(`select id from "Application" where "profileId"=$1`, [yes])).toHaveLength(1);
  const message = await waitForMail(admin, mail("yes"), new RegExp(`ندعوك إلى التقديم.*${id}2`));
  const { Text } = (await (await admin.request.get(`${MAILPIT}/api/v1/message/${message.ID}`)).json()) as { Text: string };
  expect(Text).toContain(`/ar/careers/${second.slug}?source=talent-pool`);
  const leave = new URL(Text.match(/https?:\S+\/talent-pool\/leave\?\S+/)![0]);

  // نسخة البيانات تشمل الموافقة والدعوة
  await cand.goto("/ar/account/profile");
  const [download] = await Promise.all([cand.waitForEvent("download"), cand.click('a:has-text("تنزيل نسخة من بياناتي")')]);
  const zip = unzipSync(readFileSync((await download.path())!));
  const data = JSON.parse(new TextDecoder().decode(zip["data.json"]));
  expect(data.talentPool.consents).toHaveLength(1);
  expect(data.talentPool.invitations[0].job.titleAr).toContain(`${id}2`);

  // التمديد يظهر قبل الانتهاء بشهر، ويسجل موافقة جديدة
  await sql(`update "TalentConsent" set "expiresAt" = now() + interval '10 days' where "profileId"=$1`, [yes]);
  await cand.goto("/ar/account/profile");
  const mine = pool.locator('[data-pool="company_default"]');
  await mine.locator("input[name=pool]").check();
  await mine.getByRole("button", { name: "تمديد الموافقة" }).click();
  await expect(mine.getByRole("button", { name: "تمديد الموافقة" })).toHaveCount(0);
  expect((await consents(yes)).map((c) => [c.source, c.endReason])).toEqual([["ACCOUNT", "REPLACED"], ["RENEWAL", null]]);

  // المغادرة من الرسالة دون دخول: فتح الرابط وحده لا يفعل شيئًا، ورابط غيره مرفوض
  const guest = await newPage(browser);
  await guest.goto(`${leave.pathname}?p=${no}&t=${leave.searchParams.get("t")}`);
  await expect(guest.getByText("الرابط غير صحيح.")).toBeVisible();
  await guest.goto(leave.pathname + leave.search);
  const button = guest.getByRole("button", { name: "مغادرة بنك المواهب" });
  await expect(button).toBeVisible();
  expect((await consents(yes)).at(-1)!.endReason).toBeNull();
  await button.click();
  await expect(guest.getByText("غادرت بنك المواهب.")).toBeVisible();
  expect((await consents(yes)).at(-1)!.endReason).toBe("WITHDRAWN");
  await rec.goto(`/ar/dashboard/talent-pool?q=${id}`);
  await expect(rec.getByText("لا أحد يطابق البحث.").filter({ visible: true })).toBeVisible();
  await stale.reload();
  await expect(row(stale, yes)).toHaveCount(0);

  // الموافقة مع التقديم، منفصلة عن موافقة الطلب
  await cand.goto(`/ar/careers/${second.slug}/apply?source=talent-pool`);
  await cand.locator("input[type=radio][name=resumeId]").first().check();
  await cand.check('input[name^="q_"][value=yes]');
  await cand.fill('input[type=number][name^="q_"]', "5");
  await cand.locator("input[name=consent]").filter({ visible: true }).check();
  await expect(cand.locator("input[name=pool]").filter({ visible: true })).not.toBeChecked();
  await cand.locator("input[name=pool]").filter({ visible: true }).check();
  await cand.click('button:has-text("إرسال الطلب")');
  await cand.waitForURL(/account\?applied=/);
  expect((await consents(yes)).at(-1)).toMatchObject({ companyId: "company_default", source: "APPLICATION", endReason: null });

  // موظف شركة أخرى لا يرى من وافق لهذه الشركة، ولا يفتح سيرته
  const other = `pool-${id}`;
  await sql(`insert into "Company" (id,"nameAr","nameEn","talentPoolMonths","updatedAt") values ($1,$2,$2,6,now())`, [other, `فرع ${id}`]);
  await sql(`update "User" set "companyId"=$1 where email=$2`, [other, mail("rec")]);
  const [resume] = await sql(`select id from "Resume" where "profileId"=$1`, [yes]);
  await rec.goto(`/ar/dashboard/talent-pool?q=${id}`);
  await expect(row(rec, yes)).toHaveCount(0);
  expect((await rec.request.get(`/api/resumes/${resume.id}`)).status()).toBe(404);
  // ويراه حين تسمّي موافقته شركته أيضًا
  await sql(`update "TalentConsent" set "companyId"=null, "companyIds"=array['company_default',$2] where "profileId"=$1 and "endedAt" is null`, [yes, other]);
  await rec.goto(`/ar/dashboard/talent-pool?q=${encodeURIComponent(`سارة ${id}`)}`);
  await expect(row(rec, yes)).toBeVisible();
  await expect(row(rec, yes)).not.toContainText("DevOps");
  expect((await rec.request.get(`/api/resumes/${resume.id}`)).status()).toBe(200);
  await sql(`update "Company" set "archivedAt"=now() where id=$1`, [other]);
});
