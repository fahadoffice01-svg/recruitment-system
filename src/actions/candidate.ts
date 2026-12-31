"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { z } from "zod";
import { signOut } from "@/auth";
import { canonicalCity, jobCities } from "@/lib/cities";
import { archiveApplications } from "@/lib/job-report";
import { db } from "@/lib/db";
import { requireCandidate } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { notifyApplicationSubmitted, notifyInterview, notifyOfferResponded, notifyRescheduleRequested } from "@/lib/notify";
import { bookSlot, cancellable, changeSlot, lockCandidate } from "@/lib/interviews";
import { saveResume } from "@/lib/resume";
import { uploadDocument } from "@/lib/requirements";
import { shownNotice } from "@/lib/privacy";
import { cleanSource } from "@/lib/source";
import { answerPasses, isValidAnswer, screeningScore } from "@/lib/screening";
import { clearRequestsOf } from "@/lib/data-requests";
import { deleteFolder, deleteObjects } from "@/lib/storage";
import { answerableOffer } from "@/lib/offers";
import { chosenOption } from "@/lib/talent-options";
import { recordConsent, type PoolOption } from "@/lib/talent-pool";
import { inTransaction } from "@/lib/transaction";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

export type CandidateFormState = { error?: string; ok?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const optionalUrl = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.url({ protocol: /^https?$/ }).max(300).optional(),
);
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(max).optional(),
  );

const profileSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().regex(/^\+?[0-9 ]{7,20}$/).optional(),
  ),
  city: optionalText(100).transform((v) => v && canonicalCity(v)),
  yearsOfExperience: z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(v)),
    z.number().int().min(0).max(60).optional(),
  ),
  linkedinUrl: optionalUrl,
  githubUrl: optionalUrl,
  portfolioUrl: optionalUrl,
});

export async function updateProfileAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const parsed = profileSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: `field.${String(parsed.error.issues[0]?.path[0] ?? "name")}` };
  }
  const { name, ...rest } = parsed.data;
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { name } }),
    db.candidateProfile.update({
      where: { id: profile.id },
      data: {
        phone: rest.phone ?? null,
        city: rest.city ?? null,
        yearsOfExperience: rest.yearsOfExperience ?? null,
        linkedinUrl: rest.linkedinUrl ?? null,
        githubUrl: rest.githubUrl ?? null,
        portfolioUrl: rest.portfolioUrl ?? null,
      },
    }),
  ]);
  revalidatePath("/[locale]/account", "layout");
  return { ok: true };
}

export async function uploadResumeAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const count = await db.resume.count({ where: { profileId: profile.id } });
  if (count >= 5) return { error: "tooManyResumes" };

  const result = await saveResume(profile.id, formData.get("resume") as File);
  if ("error" in result) return { error: result.error };
  await logActivity({ actorId: user.id, action: "resume.uploaded", entityType: "Resume", entityId: result.id });
  revalidatePath("/[locale]/account", "layout");
  return { ok: true };
}

export async function deleteResumeAction(formData: FormData) {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const resume = await db.resume.findFirst({
    where: { id: String(formData.get("resumeId") ?? ""), profileId: profile.id },
    include: { applications: { where: { status: "ACTIVE" }, select: { id: true } } },
  });
  // السيرة المرفقة بطلب قائم تبقى حتى يُغلق الطلب
  if (!resume || resume.applications.length > 0) return;

  await deleteObjects([resume.storageKey]);
  await db.resume.delete({ where: { id: resume.id } });
  await logActivity({ actorId: user.id, action: "resume.deleted", entityType: "Resume", entityId: resume.id });
  revalidatePath("/[locale]/account", "layout");
}

async function joinFromApplication(userId: string, profileId: string, option: PoolOption | null): Promise<boolean> {
  if (!option) return false;
  try {
    const id = await db.$transaction((tx) => recordConsent(tx, profileId, option, "APPLICATION"));
    if (id) await logActivity({ actorId: userId, action: "talent_pool.joined", entityType: "TalentConsent", entityId: id });
    return true;
  } catch (error) {
    console.error("[talent-pool] consent not recorded", error);
    return false;
  }
}

export async function applyAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  const locale = localeFrom(formData);
  const { user, profile } = await requireCandidate(locale);
  const slug = String(formData.get("slug") ?? "");

  const job = await db.job.findFirst({
    where: { slug, status: "PUBLISHED" },
    include: {
      questions: { orderBy: { order: "asc" } },
    },
  });
  if (!job || (job.closesAt && job.closesAt < new Date())) return { error: "jobClosed" };

  const existing = await db.application.findUnique({
    where: { jobId_profileId: { jobId: job.id, profileId: profile.id } },
    select: { id: true },
  });
  if (existing) return { error: "alreadyApplied" };

  const noticeId = formData.get("consent") === "on" ? await shownNotice(formData) : null;
  if (!noticeId) return { error: "consentRequired" };
  // موافقة مستقلة، وغيابها أو تغيّر عرضها لا يمنع التقديم
  const pool = await chosenOption(formData, locale);

  // وظيفة في أكثر من مدينة: يختار المتقدم ما يقبله منها
  const offered = jobCities(job);
  const cities = [...new Set(formData.getAll("cities").map(String))];
  if (cities.some((c) => !offered.includes(c))) return { error: "jobChanged" };
  if (offered.length > 1 && !cities.length) return { error: "cityRequired" };

  // الإجابات: نتحقق من كل سؤال ونحسب الاجتياز في الخادم
  const answers: { questionId: string; value: string; passed: boolean | null }[] = [];
  for (const q of job.questions) {
    const value = String(formData.get(`q_${q.id}`) ?? "").trim();
    if (!isValidAnswer(q, value)) return { error: "answerRequired" };
    answers.push({ questionId: q.id, value, passed: answerPasses(q, value) });
  }

  const coverLetter = String(formData.get("coverLetter") ?? "").trim().slice(0, 3000) || null;

  // السيرة: إما سيرة محفوظة للمتقدم أو ملف جديد
  let resumeId = String(formData.get("resumeId") ?? "");
  if (resumeId && resumeId !== "new") {
    const own = await db.resume.findFirst({ where: { id: resumeId, profileId: profile.id }, select: { id: true } });
    if (!own) return { error: "resumeMissing" };
  } else {
    const saved = await saveResume(profile.id, formData.get("resume") as File);
    if ("error" in saved) return { error: saved.error };
    resumeId = saved.id;
  }

  const knockedOut = job.questions.some(
    (q, i) => q.isKnockout && answers[i]?.passed === false,
  );

  const application = await db.$transaction(async (tx) => {
    // قد تتغير مراحل الوظيفة أو أسئلتها أثناء رفع السيرة، فنقفلها ونقرأ الحالي منها
    await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${job.id} FOR SHARE`;
    const current = await tx.job.findUnique({
      where: { id: job.id },
      select: {
        status: true,
        location: true,
        otherLocations: true,
        questions: true,
        stages: { orderBy: { order: "asc" }, take: 1, select: { id: true } },
      },
    });
    const asked = new Set(job.questions.map((q) => q.id));
    const sameQuestions = current?.questions.length === asked.size && current.questions.every((q) => asked.has(q.id));
    const sameCities = !!current && JSON.stringify(jobCities(current)) === JSON.stringify(offered);
    if (!current || current.status !== "PUBLISHED" || !sameQuestions || !sameCities) return null;
    const value = new Map(answers.map((a) => [a.questionId, a.value]));
    return tx.application.create({
      data: {
        jobId: job.id,
        profileId: profile.id,
        resumeId,
        coverLetter,
        cities: offered.length > 1 ? cities : [],
        source: cleanSource(formData.get("source")) ?? "careers",
        stageId: current.stages[0]?.id ?? null,
        status: knockedOut ? "REJECTED" : "ACTIVE",
        rejectionReason: knockedOut ? "knockout" : null,
        closedAt: knockedOut ? new Date() : null,
        // الأوزان من القراءة المقفلة، فقد تتغير أثناء رفع السيرة
        score: screeningScore(current.questions.map((question) => ({ question, value: value.get(question.id)! }))),
        answers: { create: answers },
        consents: { create: { profileId: profile.id, noticeId, event: "APPLIED" } },
      },
      select: { id: true },
    });
  });
  if (!application) return { error: "jobChanged" };
  await logActivity({
    actorId: user.id,
    action: knockedOut ? "application.auto_rejected" : "application.submitted",
    entityType: "Application",
    entityId: application.id,
    metadata: { jobId: job.id },
  });
  await notifyApplicationSubmitted(application.id, knockedOut);
  // الطلب وصل. خلل هنا لا يظهر كأنه فشل التقديم، ويُبلَّغ من وضع العلامة ولم تُسجل موافقته
  const missed = formData.get("pool") === "on" && !(await joinFromApplication(user.id, profile.id, pool));

  return redirect({ href: `/account?applied=${application.id}${missed ? "&pool=missed" : ""}`, locale });
}

export async function withdrawAction(formData: FormData) {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const app = await db.application.findFirst({
    where: { id: String(formData.get("applicationId") ?? ""), profileId: profile.id, status: "ACTIVE" },
    select: { id: true },
  });
  if (!app) return;
  const openInterviews = await db.$transaction(async (tx) => {
    // القراءة بعد تحديث الطلب، فتشمل مقابلة حُجزت الآن من نافذة أخرى
    const claimed = await tx.application.updateMany({ where: { id: app.id, status: "ACTIVE" }, data: { status: "WITHDRAWN", closedAt: new Date() } });
    if (claimed.count !== 1) return null;
    const open = await tx.interview.findMany({ where: { applicationId: app.id, ...cancellable() }, select: { id: true } });
    await tx.interview.updateMany({ where: { id: { in: open.map((i) => i.id) } }, data: { status: "CANCELLED" } });
    return open;
  });
  if (!openInterviews) return;
  await logActivity({ actorId: user.id, action: "application.withdrawn", entityType: "Application", entityId: app.id });
  for (const iv of openInterviews) await notifyInterview(iv.id, "interview.cancelled", { candidate: false });
  revalidatePath("/[locale]/account", "layout");
}

export async function deleteAccountAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  const locale = localeFrom(formData);
  const { user, profile } = await requireCandidate(locale);
  if (String(formData.get("confirm") ?? "").trim() !== user.email) return { error: "confirmMismatch" };

  const resumes = await db.resume.findMany({ where: { profileId: profile.id }, select: { storageKey: true } });
  const documents = await db.applicationRequirement.findMany({ where: { storageKey: { not: null }, application: { profileId: profile.id } }, select: { storageKey: true } });
  await deleteObjects([...resumes, ...documents].map((r) => r.storageKey!));
  // الحذف يتتابع على الملف والسير والطلبات والإجابات (onDelete: Cascade)
  await db.$transaction(async (tx) => {
    await lockCandidate(tx, profile.id);
    // أعداد فقط لتقارير الوظائف، لا شيء يدل على صاحبها
    await archiveApplications(tx, { profileId: profile.id });
    await clearRequestsOf(tx, profile.id);
    await tx.user.delete({ where: { id: user.id } });
  });
  // ملف رُفع من نافذة أخرى أثناء الحذف
  await deleteFolder(profile.id).catch((error) => console.error("[account] folder not swept", profile.id, error));
  // نسجل الحدث بلا ربط بالمستخدم المحذوف وبلا بيانات شخصية
  await logActivity({ actorId: null, action: "account.deleted", entityType: "User", entityId: user.id });

  await signOut({ redirect: false });
  return redirect({ href: "/", locale });
}

/** مقابلة قادمة تخص المتقدم الحالي */
async function ownUpcomingInterview(profileId: string, interviewId: string) {
  return db.interview.findFirst({
    where: {
      id: interviewId,
      application: { profileId, status: "ACTIVE" },
      status: { in: ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] },
      scheduledAt: { gt: new Date() },
    },
    select: { id: true },
  });
}

/** يكتب رد المتقدم فقط إن لم تتغير المقابلة منذ عرضها له، فلا يؤكد موعدًا لم يره */
async function answerInterview(id: string, formData: FormData, data: { status: "CONFIRMED" | "RESCHEDULE_REQUESTED"; candidateNote: string | null }) {
  const seen = new Date(String(formData.get("version") ?? ""));
  if (Number.isNaN(seen.getTime())) return false;
  const { count } = await db.interview.updateMany({
    where: { id, updatedAt: seen, status: { in: ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] } },
    data,
  });
  revalidatePath("/[locale]", "layout");
  return count === 1;
}

export async function confirmInterviewAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const interview = await ownUpcomingInterview(profile.id, String(formData.get("interviewId") ?? ""));
  if (!interview) return { error: "interviewUnavailable" };
  if (!(await answerInterview(interview.id, formData, { status: "CONFIRMED", candidateNote: null }))) return { error: "interviewChanged" };
  await logActivity({ actorId: user.id, action: "interview.confirmed", entityType: "Interview", entityId: interview.id });
  return { ok: true };
}

export async function requestRescheduleAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const interview = await ownUpcomingInterview(profile.id, String(formData.get("interviewId") ?? ""));
  if (!interview) return { error: "interviewUnavailable" };
  const note = String(formData.get("note") ?? "").trim();
  if (note.length < 3 || note.length > 500) return { error: "rescheduleNote" };
  if (!(await answerInterview(interview.id, formData, { status: "RESCHEDULE_REQUESTED", candidateNote: note }))) return { error: "interviewChanged" };
  await logActivity({ actorId: user.id, action: "interview.reschedule_requested", entityType: "Interview", entityId: interview.id });
  await notifyRescheduleRequested(interview.id);
  return { ok: true };
}

async function pickSlot(formData: FormData, pick: typeof bookSlot): Promise<CandidateFormState> {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const start = new Date(String(formData.get("start") ?? ""));
  if (Number.isNaN(start.getTime())) return { error: "slotRequired" };
  const { error } = await pick({ id: user.id, profileId: profile.id }, String(formData.get("id") ?? ""), start);
  // عند سبق غيره إلى الموعد تُعرض المواعيد الباقية مع رسالة الخطأ
  revalidatePath("/[locale]", "layout");
  return error ? { error } : { ok: true };
}

/** حجز موعد من دعوة المقابلة */
export async function bookSlotAction(_prev: CandidateFormState, formData: FormData): Promise<CandidateFormState> {
  return pickSlot(formData, bookSlot);
}

/** تغيير الموعد المحجوز، مرة واحدة وقبله بيوم على الأقل */
export async function changeSlotAction(_prev: CandidateFormState, formData: FormData): Promise<CandidateFormState> {
  return pickSlot(formData, changeSlot);
}

/** رفع مستند مطلوب لطلب قائم، أو استبداله قبل قبوله */
export async function uploadDocumentAction(_prev: CandidateFormState, formData: FormData): Promise<CandidateFormState> {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const { error } = await uploadDocument({ id: user.id, profileId: profile.id }, String(formData.get("applicationId") ?? ""), String(formData.get("requirementId") ?? ""), formData.get("document") as File | null);
  revalidatePath("/[locale]", "layout");
  return error ? { error } : { ok: true };
}

/** قبول العرض الوظيفي أو رفضه */
export async function respondOfferAction(formData: FormData) {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const answer = String(formData.get("answer") ?? "");
  if (answer !== "accept" && answer !== "decline") return;
  const offer = await db.offer.findFirst({
    where: { applicationId: String(formData.get("applicationId") ?? ""), ...answerableOffer(), application: { profileId: profile.id, status: "ACTIVE" } },
    include: { application: { select: { id: true, jobId: true } } },
  });
  // انتهت المهلة والصفحة مفتوحة: تُعرض الحالة الجديدة
  if (!offer) return revalidatePath("/[locale]/account", "page");

  if (answer === "accept") {
    const hired = await db.pipelineStage.findFirst({
      where: { jobId: offer.application.jobId, kind: "HIRED" },
      orderBy: { order: "asc" },
      select: { id: true },
    });
    const accepted = await inTransaction(async (tx) => {
      const active = await tx.application.updateMany({
        where: { id: offer.application.id, status: "ACTIVE" },
        data: { status: "HIRED", ...(hired ? { stageId: hired.id, stageEnteredAt: new Date() } : {}) },
      });
      const claimed = await tx.offer.updateMany({ where: { id: offer.id, ...answerableOffer() }, data: { status: "ACCEPTED", respondedAt: new Date() } });
      return active.count === 1 && claimed.count === 1;
    });
    if (!accepted) return;
  } else {
    // قد يكون المدير سجّل القبول في اللحظة نفسها
    const declined = await db.offer.updateMany({ where: { id: offer.id, ...answerableOffer() }, data: { status: "DECLINED", respondedAt: new Date() } });
    if (declined.count !== 1) return;
  }
  await logActivity({
    actorId: user.id,
    action: answer === "accept" ? "offer.accepted" : "offer.declined",
    entityType: "Application",
    entityId: offer.application.id,
  });
  await notifyOfferResponded(offer.application.id, answer === "accept");
  revalidatePath("/[locale]", "layout");
}
