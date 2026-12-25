import { expect, test } from "@playwright/test";
import { ADMIN, approveJob, createDraftJob, createUser, login, newPage, registerAndApply, sql, stamp, waitForMail } from "./helpers";

test("weighted answers rank applications, flag duplicates and propose a shortlist", async ({ browser }) => {
  test.setTimeout(240_000);
  const id = stamp();
  const mail = (who: string) => `${who}-${id}@example.com`;
  const admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  await createUser(admin, `Lead ${id}`, mail("lead"), "staff-pass-1", "INTERVIEWER");
  const jobId = await createDraftJob(admin, id, { weights: ["4", "6"] });
  const slug = await approveJob(admin);
  // الأقل نقاطًا يتقدم أولًا
  const people = [
    { name: `Low ${id}`, years: "1" },
    { name: `High ${id}`, years: "5" },
    { name: `Tied ${id}`, years: "3" },
  ];
  let candidate;
  for (const [i, p] of people.entries()) {
    candidate = await registerAndApply(browser, { slug, name: p.name, email: mail(`c${i}`), resume: "tests/fixtures/sample-cv.pdf", resident: "yes", years: p.years });
  }
  // المتقدم لا يرى نقاطه
  await expect(candidate!.getByText(/نقاط المطابقة|من 100/)).toHaveCount(0);

  const cards = admin.locator("li[data-card]");
  await admin.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText("100 من 100");
  await expect(cards.nth(2)).toContainText(people[0].name);
  await expect(cards.nth(2)).toContainText("70 من 100");

  // الجوال نفسه بصيغتين في حسابين
  const setPhone = (who: string, phone: string) => sql(`UPDATE "CandidateProfile" SET "phone" = $1 WHERE "userId" = (SELECT "id" FROM "User" WHERE "email" = $2)`, [phone, who]);
  const digits = id.slice(-8);
  await setPhone(mail("c0"), `05${digits}`);
  await setPhone(mail("c1"), `+966 5${digits}`);
  await admin.reload();
  await expect(admin.getByText("قد يكون مكررًا")).toHaveCount(2);
  await cards.filter({ hasText: people[0].name }).getByRole("link").click();
  await expect(admin.locator("[data-score]")).toContainText("70 من 100");
  await expect(admin.getByText("30 من 60 نقطة")).toBeVisible();
  await expect(admin.locator("[data-related]")).toContainText("رقم الجوال نفسه");

  // الأسئلة مقفلة والأوزان لا: سؤال الإقامة وحده يساوي بين الجميع
  const setWeights = async (weights: string[]) => {
    await admin.goto(`/ar/dashboard/jobs/${jobId}/edit`);
    for (const [i, w] of weights.entries()) await admin.locator("input[data-weight]").nth(i).fill(w);
    await admin.selectOption("select[name=hiringManagerId]", { label: `Lead ${id}` });
    await admin.click('button:has-text("حفظ")');
    await admin.waitForURL(new RegExp(`/jobs/${jobId}$`));
  };
  await setWeights(["4", "0"]);
  await admin.goto(`/ar/dashboard/candidates?job=${jobId}`);
  await expect(admin.locator("td[data-score]")).toHaveText(["100", "100", "100"]);
  // بلا أوزان لا نقاط ولا قائمة
  await setWeights(["0", "0"]);
  await admin.goto(`/ar/dashboard/jobs/${jobId}/shortlist`);
  await expect(admin.getByText("لا توجد أوزان لأسئلة هذه الوظيفة")).toBeVisible();
  await setWeights(["5", "5"]);

  // أعلى مرشح واحد، ومعه من يساويه. ومن لم يُختر يبقى مكانه
  await admin.goto(`/ar/dashboard/jobs/${jobId}/shortlist?top=1`);
  const proposed = admin.locator("[data-shortlist]");
  await expect(proposed).toHaveCount(2);
  await proposed.filter({ hasText: people[2].name }).locator("input").uncheck();
  await admin.click('button:has-text("تأكيد القائمة")');
  await expect(admin.locator("[role=status]")).toContainText("نُقل 1 إلى المرحلة التالية، وأُرسل 1 إلى المدير المباشر");
  await waitForMail(admin, mail("lead"), /مرشحون ينتظرون رأيك/);
  await expect(proposed).toHaveCount(1);
  await admin.goto(`/ar/dashboard/jobs/${jobId}/pipeline`);
  const column = (i: number) => admin.locator("section[data-stage]").nth(i).locator("li[data-card]");
  await expect(column(0)).toHaveCount(2);
  await expect(column(1)).toHaveCount(1);
  await expect(column(1)).toContainText(people[1].name);
});
