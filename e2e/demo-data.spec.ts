import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, createUser, login, newPage, waitForMail } from "./helpers";

/**
 * بيانات تجريبية: حسابات لكل دور، أقسام ووظائف، ومتقدمون في مراحل مختلفة.
 * كل خطوة تُنفَّذ من واجهة النظام نفسها، فهي اختبار للنظام أيضًا.
 * تُشغَّل مرة واحدة على قاعدة بيانات لا تحوي هذه الحسابات.
 */
test.describe.configure({ mode: "serial" });

const STAFF_PASS = "Demo-Staff-2026";
const CAND_PASS = "Demo-Cand-2026";
const RESUME = "tests/fixtures/sample-cv.pdf";
const RESUME_DOCX = "tests/fixtures/sample-cv.docx";

const staff = {
  hr: { name: "سارة القحطاني", email: "hr@example.com", role: "HR_MANAGER" },
  recruiter: { name: "نورة العتيبي", email: "recruiter@example.com", role: "RECRUITER" },
  manager: { name: "فيصل الغامدي (المدير المباشر)", email: "manager@example.com", role: "INTERVIEWER" },
  interviewer: { name: "عبدالله الحربي", email: "interviewer@example.com", role: "INTERVIEWER" },
};

const jobs = [
  {
    key: "devops", dept: "البنية التحتية", deptEn: "Infrastructure",
    titleAr: "مهندس DevOps أول", titleEn: "Senior DevOps Engineer", location: "الرياض",
    descAr: "نبحث عن مهندس DevOps لإدارة البنية السحابية وأنظمة النشر الآلي (CI/CD) ومراقبة الأنظمة.",
    descEn: "We are looking for a DevOps engineer to run our cloud infrastructure, CI/CD and monitoring.",
  },
  {
    key: "backend", dept: "تطوير البرمجيات", deptEn: "Software Engineering",
    titleAr: "مطور Backend", titleEn: "Backend Developer", location: "جدة",
    descAr: "نبحث عن مطور خلفيات بخبرة في Node.js وPostgreSQL لبناء واجهات برمجية (APIs) موثوقة.",
    descEn: "We are hiring a backend developer with Node.js and PostgreSQL experience to build reliable APIs.",
  },
  {
    key: "qa", dept: "تطوير البرمجيات", deptEn: "Software Engineering",
    titleAr: "مهندس ضمان جودة", titleEn: "QA Engineer", location: "الرياض",
    descAr: "نبحث عن مهندس ضمان جودة لكتابة الاختبارات الآلية ومتابعة جودة الإصدارات قبل إطلاقها.",
    descEn: "We need a QA engineer to write automated tests and own release quality before launch.",
  },
] as const;

type Cand = { name: string; email: string; job: (typeof jobs)[number]["key"]; source?: string; resume: string };
const cands: Record<string, Cand> = {
  reem: { name: "ريم الشهري", email: "reem@example.com", job: "devops", source: "linkedin", resume: RESUME },
  omar: { name: "Omar Haddad", email: "omar@example.com", job: "devops", resume: RESUME_DOCX },
  khalid: { name: "خالد الزهراني", email: "khalid@example.com", job: "backend", source: "linkedin", resume: RESUME_DOCX },
  sara: { name: "Sara Ali", email: "sara@example.com", job: "backend", resume: RESUME },
  majed: { name: "ماجد السبيعي", email: "majed@example.com", job: "qa", resume: RESUME },
  hind: { name: "هند المطيري", email: "hind@example.com", job: "qa", source: "twitter", resume: RESUME },
};

let admin: Page;
const jobInfo: Record<string, { id: string; slug: string }> = {};
const appId: Record<string, string> = {};
const candPage: Record<string, Page> = {};

const column = (page: Page, name: string) =>
  page.locator("section[data-stage]", { has: page.locator("h2", { hasText: name }) });

async function apply(browser: Browser, c: Cand) {
  const page = await newPage(browser);
  const { slug } = jobInfo[c.job];
  const path = `/careers/${slug}/apply${c.source ? `?source=${c.source}` : ""}`;
  await page.goto(`/ar/register?next=${encodeURIComponent(path)}`);
  await page.fill("input[name=name]", c.name);
  await page.fill("input[name=email]", c.email);
  await page.fill("input[name=password]", CAND_PASS);
  await page.check("input[name=consent]");
  await page.click("button[type=submit]");
  await page.waitForURL(/\/careers\/[^?]+\/apply/);
  await page.setInputFiles("input[name=resume]", c.resume);
  await page.check("input[name=consent]");
  await page.click('button:has-text("إرسال الطلب")');
  await page.waitForURL(/account\?applied=/);
  return page;
}

async function moveTo(key: string, stage: string) {
  const c = cands[key];
  await admin.goto(`/ar/dashboard/jobs/${jobInfo[c.job].id}/pipeline`);
  await admin.locator("li[data-card]", { hasText: c.name }).locator("select").selectOption({ label: stage });
  await expect(column(admin, stage).locator("li[data-card]", { hasText: c.name })).toBeVisible();
}

async function schedule(key: string, days: number, time: string, interviewerName: string) {
  await admin.goto(`/ar/dashboard/applications/${appId[key]}`);
  const ymd = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await admin.selectOption("select[name=type]", "TECHNICAL");
  await admin.fill("input[name=scheduledAt]", `${ymd}T${time}`);
  await admin.fill("input[name=meetingUrl]", "https://meet.example.com/demo");
  await admin.check(`label:has-text("${interviewerName}") input`);
  await admin.click('button:has-text("جدولة المقابلة")');
  await expect(admin.locator("li[data-interview]").first()).toContainText(interviewerName);
}

test("admin creates staff accounts for every role", async ({ browser }) => {
  admin = await newPage(browser);
  await login(admin, ADMIN.email, ADMIN.password);
  for (const s of Object.values(staff)) await createUser(admin, s.name, s.email, STAFF_PASS, s.role);
});

test("departments and three published jobs", async () => {
  await admin.goto("/ar/dashboard/departments");
  for (const [ar, en] of [["البنية التحتية", "Infrastructure"], ["تطوير البرمجيات", "Software Engineering"]]) {
    await admin.fill("input[name=nameAr]", ar);
    await admin.fill("input[name=nameEn]", en);
    await admin.click('button:has-text("إضافة")');
    await expect(admin.getByText(ar).first()).toBeVisible();
  }
  for (const j of jobs) {
    await admin.goto("/ar/dashboard/jobs/new");
    await admin.fill("input[name=titleAr]", j.titleAr);
    await admin.fill("input[name=titleEn]", j.titleEn);
    await admin.fill("input[name=location]", j.location);
    await admin.locator("select[name=departmentId]").selectOption({ label: j.dept });
    await admin.fill("textarea[name=descriptionAr]", j.descAr);
    await admin.fill("textarea[name=descriptionEn]", j.descEn);
    await admin.click('button:has-text("حفظ")');
    await admin.waitForURL(/dashboard\/jobs\/(?!new)[a-z0-9]+$/);
    const id = admin.url().split("/").pop()!;
    await admin.click('button:has-text("اعتماد ونشر")');
    const link = admin.getByText("عرض صفحة الوظيفة العامة");
    await expect(link).toBeVisible();
    jobInfo[j.key] = { id, slug: (await link.getAttribute("href"))!.split("/careers/")[1] };
  }
});

test("six candidates register and apply", async ({ browser }) => {
  for (const [key, c] of Object.entries(cands)) candPage[key] = await apply(browser, c);
  for (const [key, c] of Object.entries(cands)) {
    await admin.goto(`/ar/dashboard/jobs/${jobInfo[c.job].id}/pipeline`);
    appId[key] = (await admin.locator("li[data-card]", { hasText: c.name }).getAttribute("data-card"))!;
  }
  await waitForMail(admin, cands.reem.email, /استلمنا طلبك/);
});

test("candidates move through the stages", async () => {
  await moveTo("sara", "فرز أولي");
  await moveTo("khalid", "مقابلة هاتفية");
  await moveTo("reem", "مقابلة هاتفية");
  await moveTo("hind", "مقابلة هاتفية");
  await schedule("khalid", 3, "11:00", staff.manager.name);
  await schedule("reem", 1, "10:00", staff.manager.name);
  await schedule("hind", 2, "13:00", staff.interviewer.name);
});

test("direct manager sees only assigned candidates and gives feedback", async ({ browser }) => {
  const mgr = await newPage(browser);
  await login(mgr, staff.manager.email, STAFF_PASS);
  await mgr.goto("/ar/dashboard/interviews");
  await expect(mgr.getByText(cands.reem.name)).toBeVisible();
  await expect(mgr.getByText(cands.khalid.name)).toBeVisible();
  await expect(mgr.getByText(cands.hind.name)).toHaveCount(0);

  for (const [key, rec, note] of [["reem", "STRONG_YES", "خبرة ممتازة في Kubernetes وTerraform"], ["khalid", "YES", "أساس قوي في PostgreSQL"]] as const) {
    await mgr.goto(`/ar/dashboard/applications/${appId[key]}`);
    await mgr.selectOption("select[name=rating]", key === "reem" ? "5" : "4");
    await mgr.selectOption("select[name=recommendation]", rec);
    await mgr.fill("textarea[name=strengths]", note);
    await mgr.click('button:has-text("حفظ التقييم")');
    await expect(mgr.getByText("تم حفظ التقييم")).toBeVisible();
  }
  await mgr.goto(`/ar/dashboard/applications/${appId.omar}`);
  await expect(mgr).toHaveURL(/\/ar\/dashboard$/);
  await mgr.goto("/ar/dashboard/users");
  await expect(mgr).toHaveURL(/\/ar\/dashboard$/);
});

test("interviewer gives feedback on their interview", async ({ browser }) => {
  const iv = await newPage(browser);
  await login(iv, staff.interviewer.email, STAFF_PASS);
  await iv.goto(`/ar/dashboard/applications/${appId.hind}`);
  await iv.selectOption("select[name=rating]", "4");
  await iv.selectOption("select[name=recommendation]", "YES");
  await iv.fill("textarea[name=strengths]", "خبرة جيدة في الاختبارات الآلية");
  await iv.click('button:has-text("حفظ التقييم")');
  await expect(iv.getByText("تم حفظ التقييم")).toBeVisible();
});

test("offers: Reem accepts and is hired, Hind has a pending offer", async () => {
  for (const [key, salary] of [["reem", "28000"], ["hind", "16000"]] as const) {
    await admin.goto(`/ar/dashboard/applications/${appId[key]}`);
    await admin.fill("input[name=salary]", salary);
    await admin.click('button:has-text("حفظ مسودة العرض")');
    await admin.click('button:has-text("اعتماد العرض وإرساله")');
    await expect(admin.getByText("أُرسل للمتقدم")).toBeVisible();
  }
  const reem = candPage.reem;
  await reem.goto("/ar/account");
  await expect(reem.getByText("لديك عرض وظيفي")).toBeVisible();
  await reem.click('button:has-text("قبول العرض")');
  await expect(reem.getByText("قبله المتقدم")).toBeVisible();
});

test("Omar is rejected with an internal reason", async () => {
  await admin.goto(`/ar/dashboard/applications/${appId.omar}`);
  await admin.selectOption("select[name=reason]", "experience");
  await admin.fill("textarea[name=note]", "خبرة أقل من المطلوب للمستوى الأول");
  await admin.click('button:has-text("رفض المرشح")');
  await expect(admin.getByText("سبب الرفض: الخبرة غير كافية")).toBeVisible();
  const omar = candPage.omar;
  await omar.goto("/ar/account");
  await expect(omar.getByText("لم يتم اختيارك")).toBeVisible();
  expect(await omar.locator("body").innerText()).not.toContain("خبرة أقل");
});

test("each role can sign in and sees the right pages", async ({ browser }) => {
  const hr = await newPage(browser);
  await login(hr, staff.hr.email, STAFF_PASS);
  await hr.goto("/ar/dashboard/reports");
  await expect(hr.getByRole("heading", { name: "التقارير" })).toBeVisible();

  const rec = await newPage(browser);
  await login(rec, staff.recruiter.email, STAFF_PASS);
  await rec.goto(`/ar/dashboard/jobs/${jobInfo.backend.id}/pipeline`);
  await expect(rec.locator("li[data-card]", { hasText: cands.sara.name })).toBeVisible();

  const cand = await newPage(browser);
  await login(cand, cands.majed.email, CAND_PASS);
  await expect(cand).toHaveURL(/\/account/);
  await cand.goto("/ar/dashboard");
  await expect(cand).not.toHaveURL(/\/dashboard/);

  await admin.goto(`/ar/dashboard/jobs/${jobInfo.devops.id}/pipeline`);
  await expect(column(admin, "تعيين").locator("li[data-card]", { hasText: cands.reem.name })).toBeVisible();
});
