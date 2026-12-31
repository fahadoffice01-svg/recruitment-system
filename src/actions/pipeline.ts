"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { staffOf } from "@/lib/scope";
import { requireScoped } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { REJECTION_REASONS, zonedLocalToUtc } from "@/lib/pipeline";
import { OPEN_INTERVIEW, closeInvites, createInvite, enterInterviewStage, findConflicts, inviteWindow, lockCandidate, lockInterviewers } from "@/lib/interviews";
import { findPolicy, offerFacts, offerJobSelect, pendingApproval, sendOffer, startApproval } from "@/lib/approvals";
import { notifyApprovalNeeded, notifyApprovalStep, notifyInterview, notifyInterviewChanged, notifyOffer } from "@/lib/notify";
import { markReviewHandled } from "@/lib/manager-review";
import { moveApplications } from "@/lib/move-applications";
import { extendOffer, isOfferExpired } from "@/lib/offers";
import { rejectApplication } from "@/lib/reject";
import { REQUIREMENT_DECISIONS, decideRequirement, hasMissingBefore, isOfferBlocked } from "@/lib/requirements";
import { isFeedbackLocked } from "@/lib/scorecard";
import { inTransaction } from "@/lib/transaction";
import { isOfferCity, jobCities } from "@/lib/cities";
import { OFFER_VIEWERS, STAFF_ROLES, can } from "@/lib/roles";
import type { Prisma } from "@/generated/prisma/client";
import { routing } from "@/i18n/routing";

export type PipelineState = { error?: string; ok?: boolean; /** من ينشغل في الموعد المختار */ conflict?: string[]; candidateBusy?: boolean; /** إجازة رسمية في اليوم المختار */ holiday?: string; conflictKey?: string } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const str = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();

/** نسخة السجل التي رآها المستخدم في الصفحة (updatedAt) */
function version(formData: FormData): Date | null {
  const date = new Date(str(formData, "version"));
  return Number.isNaN(date.getTime()) ? null : date;
}

function refresh(applicationId: string) {
  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
  return applicationId;
}

async function activeApplication(id: string) {
  const app = await db.application.findUnique({
    where: { id },
    select: { id: true, jobId: true, profileId: true, status: true, stageId: true, stage: { select: { kind: true, order: true } }, job: { select: { companyId: true } } },
  });
  return app && { ...app, companyId: app.job.companyId };
}

/** نقل مرشح إلى مرحلة أخرى في الوظيفة نفسها */
export async function moveStageAction(formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || app.status !== "ACTIVE") return { error: "notActive" };

  const stage = await db.pipelineStage.findUnique({ where: { id: str(formData, "stageId") } });
  if (!stage || stage.jobId !== app.jobId) return { error: "invalidStage" };
  if (stage.id === app.stageId) return { ok: true };

  if (stage.kind !== "HIRED") {
    if (!(await moveApplications(user.id, [app.id], stage)).length) {
      return { error: (await hasMissingBefore(db, app.id, app.jobId, stage.order)) ? "requirementsMissing" : "notActive" };
    }
    refresh(app.id);
    return { ok: true };
  }

  // التعيين يحدث عادةً بقبول المتقدم للعرض. اليدوي لعرض مُعتمد ومُرسل قُبل خارج النظام، ولمدير التوظيف فقط
  if (!can(user, "offers.approve")) return { error: "hireNeedsManager" };
  const hired = await inTransaction(async (tx) => {
    const active = await tx.application.updateMany({
      where: { id: app.id, status: "ACTIVE" },
      data: { stageId: stage.id, stageEnteredAt: new Date(), status: "HIRED" },
    });
    const claimed = await tx.offer.updateMany({
      where: { applicationId: app.id, status: "SENT" },
      data: { status: "ACCEPTED", respondedAt: new Date() },
    });
    return active.count === 1 && claimed.count === 1;
  });
  if (!hired) return { error: "hireNeedsOffer" };
  await logActivity({
    actorId: user.id,
    action: "application.hired",
    entityType: "Application",
    entityId: app.id,
    metadata: { from: app.stageId, to: stage.id, offerAccepted: "outside_system" },
  });
  refresh(app.id);
  return { ok: true };
}

const rejectSchema = z.object({
  reason: z.enum(REJECTION_REASONS),
  note: z.string().trim().max(2000).optional(),
});

/** رفض مرشح من أي مرحلة مع ذكر السبب */
export async function rejectAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || app.status !== "ACTIVE") return { error: "notActive" };
  const parsed = rejectSchema.safeParse({ reason: str(formData, "reason"), note: str(formData, "note") || undefined });
  if (!parsed.success) return { error: "reasonRequired" };
  if (!(await rejectApplication(user.id, app.id, parsed.data.reason, parsed.data.note))) return { error: "notActive" };
  refresh(app.id);
  return { ok: true };
}

/** إعادة طلب مرفوض إلى المسار (لتصحيح رفض بالخطأ) */
export async function reopenApplicationAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || app.status !== "REJECTED") return;
  const reopened = await inTransaction(async (tx) => {
    // الوظيفة أولًا، فلا تتغير مدنها الآن
    await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${app.jobId} FOR SHARE`;
    const { count } = await tx.application.updateMany({ where: { id: app.id, status: "REJECTED" }, data: { status: "ACTIVE", rejectionReason: null, closedAt: null, stageEnteredAt: new Date() } });
    if (count !== 1) return false;
    const offer = await tx.offer.findUnique({ where: { applicationId: app.id }, select: { status: true, location: true } });
    const job = await tx.job.findUniqueOrThrow({ where: { id: app.jobId }, select: { location: true, otherLocations: true } });
    // عرض أُرسل لمدينة حُذفت بعد الرفض لا يعود قابلًا للقبول
    if (offer?.status === "SENT" && !isOfferCity(offer.location, job)) await tx.offer.update({ where: { applicationId: app.id }, data: { expiresAt: new Date() } });
    return true;
  });
  if (!reopened) return;
  await logActivity({ actorId: user.id, action: "application.reopened", entityType: "Application", entityId: app.id });
  refresh(app.id);
}

export async function rateAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const rating = Number(formData.get("rating"));
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return;
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app) return;
  await db.application.update({ where: { id: app.id }, data: { rating } });
  await logActivity({ actorId: user.id, action: "application.rated", entityType: "Application", entityId: app.id, metadata: { rating } });
  refresh(app.id);
}

export async function addNoteAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const body = str(formData, "body");
  if (body.length < 1 || body.length > 2000) return { error: "noteLength" };
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app) return { error: "notFound" };
  await db.note.create({ data: { applicationId: app.id, authorId: user.id, body } });
  refresh(app.id);
  return { ok: true };
}

export async function deleteNoteAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const note = await db.note.findUnique({ where: { id: str(formData, "noteId") } });
  // كل موظف يحذف ملاحظاته فقط
  if (!note || note.authorId !== user.id) return;
  await db.note.delete({ where: { id: note.id } });
  refresh(note.applicationId);
}

export async function addTagAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const name = str(formData, "tag").replace(/\s+/g, " ").slice(0, 40);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || name.length < 1) return;
  const tag = await db.tag.upsert({ where: { name }, update: {}, create: { name } });
  await db.tagOnApplication.upsert({
    where: { applicationId_tagId: { applicationId: app.id, tagId: tag.id } },
    update: {},
    create: { applicationId: app.id, tagId: tag.id },
  });
  await logActivity({ actorId: user.id, action: "application.tagged", entityType: "Application", entityId: app.id, metadata: { tag: name } });
  refresh(app.id);
}

export async function removeTagAction(formData: FormData) {
  await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const applicationId = str(formData, "applicationId");
  await db.tagOnApplication.deleteMany({ where: { applicationId, tagId: str(formData, "tagId") } });
  refresh(applicationId);
}

/** قبول بند أو طلب بديل له أو استثناؤه أو التراجع عن القرار */
export async function decideRequirementAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const decision = REQUIREMENT_DECISIONS.find((d) => d === formData.get("decision"));
  if (!decision) return { error: "requirementChanged" };
  const applicationId = str(formData, "applicationId");
  const { error } = await decideRequirement(user, applicationId, str(formData, "requirementId"), decision, str(formData, "reason"), str(formData, "version"));
  refresh(applicationId);
  return error ? { error } : { ok: true };
}

// ---------------- المقابلات ----------------

const interviewSchema = z
  .object({
    type: z.enum(["PHONE", "TECHNICAL", "ONSITE", "FINAL"]),
    scheduledAt: z.string(),
    durationMinutes: z.coerce.number().int().min(15).max(480),
    location: z.string().trim().max(200).optional(),
    meetingUrl: z.url({ protocol: /^https$/ }).max(500).optional(),
    interviewerIds: z.array(z.string().min(1)).min(1).max(10),
  })
  .refine((v) => v.location || v.meetingUrl, { path: ["location"] });

const interviewFieldError = (field?: PropertyKey) =>
  field === "interviewerIds" ? "interviewersRequired" : field === "meetingUrl" ? "meetingUrl" : field === "location" ? "placeRequired" : "invalidInput";

/** قراءة نموذج المقابلة والتحقق منه، للجدولة والتعديل */
async function parseInterview(formData: FormData, companyId: string, current: string[] = []) {
  const parsed = interviewSchema.safeParse({
    type: str(formData, "type"),
    scheduledAt: str(formData, "scheduledAt"),
    durationMinutes: str(formData, "durationMinutes"),
    location: str(formData, "location") || undefined,
    meetingUrl: str(formData, "meetingUrl") || undefined,
    interviewerIds: formData.getAll("interviewerIds").map(String),
  });
  if (!parsed.success) {
    return { error: interviewFieldError(parsed.error.issues[0]?.path[0]) };
  }
  const when = zonedLocalToUtc(parsed.data.scheduledAt);
  if (!when) return { error: "invalidInput" };

  // المقيّمون موظفون نشطون في شركة الوظيفة أو في المجموعة، أو مسندون إلى المقابلة قبل انتقالهم
  const interviewers = await db.user.findMany({
    where: { id: { in: parsed.data.interviewerIds }, isActive: true, role: { in: [...STAFF_ROLES] }, OR: [staffOf(companyId), { id: { in: current } }] },
    select: { id: true },
  });
  if (interviewers.length !== new Set(parsed.data.interviewerIds).size) return { error: "interviewersRequired" };
  return { data: parsed.data, when, interviewerIds: interviewers.map((i) => i.id) };
}

export async function scheduleInterviewAction(
  _prev: PipelineState,
  formData: FormData,
): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || app.status !== "ACTIVE") return { error: "notActive" };

  const parsed = await parseInterview(formData, app.companyId);
  if ("error" in parsed) return parsed;
  const { when, interviewerIds } = parsed;
  if (when.getTime() < Date.now()) return { error: "pastDate" };

  let interviewId = "";
  let failed: PipelineState = { error: "notActive" };
  const created = await inTransaction(async (tx) => {
    await lockCandidate(tx, app.profileId);
    await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${app.id} FOR UPDATE`;
    const current = await tx.application.findFirst({ where: { id: app.id, status: "ACTIVE" }, select: { id: true } });
    if (!current) return false;
    await lockInterviewers(tx, interviewerIds);
    failed = await timeConflict(tx, formData, { companyId: app.companyId, interviewerIds, profileId: app.profileId, start: when, durationMinutes: parsed.data.durationMinutes });
    if (failed) return false;
    const interview = await tx.interview.create({
      data: {
        applicationId: app.id,
        type: parsed.data.type,
        scheduledAt: when,
        durationMinutes: parsed.data.durationMinutes,
        location: parsed.data.location,
        meetingUrl: parsed.data.meetingUrl,
        interviewers: { create: interviewerIds.map((userId) => ({ userId })) },
      },
    });
    interviewId = interview.id;
    await closeInvites(tx, app.id);
    await enterInterviewStage(tx, app.id, user.id);
    return true;
  });
  if (!created) return failed;
  await markReviewHandled(app.id);
  await logActivity({ actorId: user.id, action: "interview.scheduled", entityType: "Interview", entityId: interviewId, metadata: { applicationId: app.id } });
  await notifyInterview(interviewId, "interview.scheduled");
  refresh(app.id);
  return { ok: true };
}

/**
 * تعارض الموعد مع مقابلة أو انشغال أو إجازة رسمية. الأخصائي يستطيع المتابعة رغمه بعد أن يراه.
 * موافقته تخص التعارض المعروض وحده: تغيير الموعد أو المقيّمين يعرض تنبيهًا جديدًا.
 */
async function timeConflict(tx: Prisma.TransactionClient, formData: FormData, request: Parameters<typeof findConflicts>[1]): Promise<PipelineState> {
  const { names, candidate, holiday } = await findConflicts(tx, request);
  if (!names.length && !candidate && !holiday) return undefined;
  const conflictKey = JSON.stringify([request.start, request.durationMinutes, [...request.interviewerIds].sort(), [...names].sort(), candidate, holiday?.id]);
  if (formData.get("allowConflict") === conflictKey) return undefined;
  return { error: names.length || candidate ? "timeConflict" : "holidayConflict", conflict: names, candidateBusy: candidate, holiday: holiday && (localeFrom(formData) === "ar" ? holiday.nameAr : holiday.nameEn), conflictKey };
}

const inviteSchema = z
  .object({
    type: z.enum(["PHONE", "TECHNICAL", "ONSITE", "FINAL"]),
    durationMinutes: z.coerce.number().int().min(15).max(480),
    location: z.string().trim().max(200).optional(),
    meetingUrl: z.url({ protocol: /^https$/ }).max(500).optional(),
    interviewerIds: z.array(z.string().min(1)).min(1).max(10),
    rangeDays: z.coerce.number().int().min(2).max(60),
    deadlineDays: z.coerce.number().int().min(1).max(30),
  })
  .refine((v) => v.location || v.meetingUrl, { path: ["location"] });

/** دعوة المرشح ليختار موعد مقابلته بنفسه */
export async function inviteAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const parsed = inviteSchema.safeParse({
    type: str(formData, "inviteType"),
    durationMinutes: str(formData, "inviteDuration"),
    location: str(formData, "inviteLocation") || undefined,
    meetingUrl: str(formData, "inviteUrl") || undefined,
    interviewerIds: [...new Set(formData.getAll("inviteInterviewers").map(String))],
    rangeDays: str(formData, "inviteRange"),
    deadlineDays: str(formData, "inviteDeadline"),
  });
  if (!parsed.success) return { error: interviewFieldError(parsed.error.issues[0]?.path[0]) };
  const { rangeDays, deadlineDays, ...input } = parsed.data;
  const applicationId = str(formData, "applicationId");
  const app = await activeApplication(applicationId);
  if (!app) return { error: "notActive" };
  const found = await db.user.count({ where: { id: { in: input.interviewerIds }, isActive: true, role: { in: [...STAFF_ROLES] }, ...staffOf(app.companyId) } });
  if (found !== input.interviewerIds.length) return { error: "interviewersRequired" };

  const result = await createInvite(user.id, applicationId, { ...input, ...(await inviteWindow(app.companyId, rangeDays, deadlineDays)) });
  if (result.error) return { error: result.error };
  refresh(applicationId);
  return { ok: true };
}

export async function cancelInviteAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const applicationId = str(formData, "applicationId");
  const { count } = await closeInvites(db, applicationId);
  if (count) await logActivity({ actorId: user.id, action: "interview.invite_cancelled", entityType: "Application", entityId: applicationId });
  refresh(applicationId);
}

/** تعديل مقابلة قائمة: الموعد أو المكان أو المقيّمون، مع إبلاغ من يعنيه التغيير فقط */
export async function updateInterviewAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const interview = await db.interview.findUnique({
    where: { id: str(formData, "interviewId") },
    include: { interviewers: { select: { userId: true } }, application: { select: { status: true, profileId: true, job: { select: { companyId: true } } } } },
  });
  const isOpen = (OPEN_INTERVIEW as readonly string[]).includes(interview?.status ?? "");
  if (!interview || !isOpen || interview.application.status !== "ACTIVE") return { error: "interviewClosed" };
  // عدّلها زميل أو رد المتقدم بعد فتح النموذج
  if (version(formData)?.getTime() !== interview.updatedAt.getTime()) return { error: "interviewConflict" };

  const before = interview.interviewers.map((i) => i.userId);
  const parsed = await parseInterview(formData, interview.application.job.companyId, before);
  if ("error" in parsed) return parsed;
  const { data, when, interviewerIds } = parsed;
  const timeChanged = when.getTime() !== interview.scheduledAt.getTime();
  if (timeChanged && when.getTime() < Date.now()) return { error: "pastDate" };

  const next = {
    type: data.type,
    scheduledAt: when,
    durationMinutes: data.durationMinutes,
    location: data.location ?? null,
    meetingUrl: data.meetingUrl ?? null,
  };
  const detailsChanged =
    timeChanged ||
    next.type !== interview.type ||
    next.durationMinutes !== interview.durationMinutes ||
    next.location !== interview.location ||
    next.meetingUrl !== interview.meetingUrl;
  const added = interviewerIds.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !interviewerIds.includes(id));
  if (!detailsChanged && !added.length && !removed.length) return { ok: true };

  let blind = false;
  let conflict: PipelineState;
  // موعد جديد يعني الجميع، وإلا فمن أُضيف الآن فقط
  const toCheck = timeChanged || next.durationMinutes !== interview.durationMinutes ? interviewerIds : added;
  const saved = await inTransaction(async (tx) => {
    await lockCandidate(tx, interview.application.profileId);
    await tx.$queryRaw`SELECT "id" FROM "Interview" WHERE "id" = ${interview.id} FOR UPDATE`;
    if (toCheck.length) {
      await lockInterviewers(tx, toCheck);
      conflict = await timeConflict(tx, formData, { companyId: timeChanged ? interview.application.job.companyId : undefined, interviewerIds: toCheck, profileId: interview.application.profileId, start: when, durationMinutes: next.durationMinutes, excludeInterviewId: interview.id });
      if (conflict) return false;
    }
    const claimed = await tx.interview.updateMany({
      where: { id: interview.id, updatedAt: interview.updatedAt, status: { in: [...OPEN_INTERVIEW] } },
      data: {
        ...next,
        // موعد جديد يحتاج تأكيدًا وتذكيرًا جديدين، ويجيب على طلب المتقدم تغيير الموعد إن وجد
        ...(timeChanged ? { status: "SCHEDULED" as const, candidateNote: null, reminderSentAt: null } : {}),
        // تغيير المكان أو النوع أو المدة يلغي التأكيد السابق فقط، ولا يخفي طلب تغيير موعد لم يُجب
        ...(!timeChanged && detailsChanged && interview.status === "CONFIRMED" ? { status: "SCHEDULED" as const } : {}),
      },
    });
    if (claimed.count !== 1) return false;
    // إزالة المقيّم نفسه قبل تقييمه تكشف له تقييمات زملائه، فيزيله زميل آخر
    if (removed.includes(user.id)) {
      const feedbacks = await tx.interviewFeedback.findMany({ where: { interviewId: interview.id }, select: { interviewerId: true } });
      blind = feedbacks.length > 0 && !feedbacks.some((f) => f.interviewerId === user.id);
      if (blind) return false;
    }
    await tx.interviewerOnInterview.deleteMany({ where: { interviewId: interview.id, userId: { in: removed } } });
    await tx.interviewerOnInterview.createMany({ data: added.map((userId) => ({ interviewId: interview.id, userId })), skipDuplicates: true });
    return true;
  });
  if (!saved && conflict) return conflict;
  if (!saved) return { error: blind ? "removeSelfBlind" : "interviewConflict" };

  await logActivity({ actorId: user.id, action: "interview.rescheduled", entityType: "Interview", entityId: interview.id, metadata: { timeChanged, added: added.length, removed: removed.length } });
  await notifyInterviewChanged(interview.id, { detailsChanged, added, removed, previous: { start: interview.scheduledAt, durationMinutes: interview.durationMinutes } });
  refresh(interview.applicationId);
  return { ok: true };
}

const INTERVIEW_TRANSITIONS = {
  complete: "COMPLETED",
  cancel: "CANCELLED",
  noShow: "NO_SHOW",
} as const;

export async function interviewStatusAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const transition = str(formData, "transition") as keyof typeof INTERVIEW_TRANSITIONS;
  const status = INTERVIEW_TRANSITIONS[transition];
  const interview = await db.interview.findUnique({ where: { id: str(formData, "interviewId") } });
  if (!status || !interview || ["COMPLETED", "CANCELLED", "NO_SHOW"].includes(interview.status)) return;
  await db.interview.update({ where: { id: interview.id }, data: { status } });
  await logActivity({ actorId: user.id, action: `interview.${transition}`, entityType: "Interview", entityId: interview.id });
  if (status === "CANCELLED") await notifyInterview(interview.id, "interview.cancelled");
  refresh(interview.applicationId);
}

const feedbackSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  recommendation: z.enum(["STRONG_YES", "YES", "NO", "STRONG_NO"]),
  strengths: z.string().trim().max(3000).optional(),
  weaknesses: z.string().trim().max(3000).optional(),
});

const NOT_ASSESSED = "na";

type ScoreInput = { id: string; nameAr: string; nameEn: string; weight: number; order: number; score: number | null };
/** صف درجة جديد بنسخة من اسم المعيار ووزنه، دون معرّف معيار الوظيفة */
const newScore = ({ nameAr, nameEn, weight, order, score }: ScoreInput) => ({ nameAr, nameEn, weight, order, score });

/**
 * تقييم المقابلة: للمقيّم المسند إليها فقط، وتقييم واحد لكل مقيّم.
 * يُعدَّل ما دام وحيدًا، ويُقفل بعد أن يرسل زميل تقييمه لأنه صار ظاهرًا له.
 */
export async function submitFeedbackAction(
  _prev: PipelineState,
  formData: FormData,
): Promise<PipelineState> {
  const user = await requireRole(localeFrom(formData), STAFF_ROLES);
  const interviewId = str(formData, "interviewId");
  const parsed = feedbackSchema.safeParse({
    rating: str(formData, "rating"),
    recommendation: str(formData, "recommendation"),
    strengths: str(formData, "strengths") || undefined,
    weaknesses: str(formData, "weaknesses") || undefined,
  });

  const result = await db.$transaction(async (tx) => {
    // قفل المقابلة يرتّب إرسال مقيّمَين في اللحظة نفسها
    await tx.$queryRaw`SELECT "id" FROM "Interview" WHERE "id" = ${interviewId} FOR UPDATE`;
    const interview = await tx.interview.findFirst({
      where: { id: interviewId, status: { notIn: ["CANCELLED", "NO_SHOW"] }, interviewers: { some: { userId: user.id } } },
      select: {
        applicationId: true,
        application: { select: { job: { select: { criteria: { orderBy: { order: "asc" } } } } } },
        feedbacks: { select: { id: true, interviewerId: true, scores: { orderBy: { order: "asc" } } } },
      },
    });
    if (!interview) return { error: "notAssigned" };
    const { applicationId } = interview;
    const mine = interview.feedbacks.find((f) => f.interviewerId === user.id);
    if (mine && isFeedbackLocked(interview, user.id)) return { error: "feedbackLocked" };
    if (!parsed.success) return { error: "feedbackInvalid" };

    // المعايير التي عرضها النموذج يجب أن تطابق المعايير الحالية بالضبط
    const criteria = mine?.scores.length ? mine.scores : interview.application.job.criteria;
    const sent = [...formData.keys()].filter((k) => k.startsWith("score_"));
    if (sent.length !== criteria.length || criteria.some((c) => !formData.has(`score_${c.id}`))) return { error: "criteriaChanged", applicationId };
    const scores: ScoreInput[] = [];
    for (const [order, c] of criteria.entries()) {
      const value = str(formData, `score_${c.id}`);
      if (value !== NOT_ASSESSED && !/^[1-5]$/.test(value)) return { error: "scoresRequired" };
      scores.push({ id: c.id, nameAr: c.nameAr, nameEn: c.nameEn, weight: c.weight, order, score: value === NOT_ASSESSED ? null : Number(value) });
    }

    // الحقل الفارغ يمسح النص السابق
    const data = { ...parsed.data, strengths: parsed.data.strengths ?? null, weaknesses: parsed.data.weaknesses ?? null };
    if (mine) {
      // تحديث الدرجات في مكانها يبقي معرّفاتها ثابتة، فيعمل النموذج المفتوح في نافذة أخرى
      const change = mine.scores.length
        ? { update: scores.map(({ id, score }) => ({ where: { id }, data: { score } })) }
        : { create: scores.map(newScore) };
      await tx.interviewFeedback.update({ where: { id: mine.id }, data: { ...data, scores: change } });
    } else {
      await tx.interviewFeedback.create({ data: { ...data, interviewId, interviewerId: user.id, scores: { create: scores.map(newScore) } } });
    }
    return { applicationId };
  });
  // عند تغيّر المعايير تُعرض الجديدة مع رسالة الخطأ. أما القفل فلا يحدّث الصفحة، حتى لا يضيع ما كتبه المقيّم
  if (result.applicationId) refresh(result.applicationId);
  if (result.error) return { error: result.error };
  await logActivity({ actorId: user.id, action: "interview.feedback", entityType: "Interview", entityId: interviewId });
  return { ok: true };
}

/** إضافة واحدة موقّتة على تقييم مقفل، دون تغيير الدرجات الأصلية */
export async function addFeedbackAddendumAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireRole(localeFrom(formData), STAFF_ROLES);
  const interviewId = str(formData, "interviewId");
  const addendum = str(formData, "addendum");
  if (addendum.length < 1 || addendum.length > 2000) return { error: "noteLength" };
  const interview = await db.interview.findFirst({
    where: { id: interviewId, interviewers: { some: { userId: user.id } } },
    select: { applicationId: true, status: true, feedbacks: { select: { interviewerId: true } } },
  });
  if (!interview || !isFeedbackLocked(interview, user.id)) return { error: "notAssigned" };
  const added = await db.interviewFeedback.updateMany({
    where: { interviewId, interviewerId: user.id, addendum: null },
    data: { addendum, addendumAt: new Date() },
  });
  refresh(interview.applicationId);
  if (added.count !== 1) return { error: "addendumExists" };
  await logActivity({ actorId: user.id, action: "interview.feedback_addendum", entityType: "Interview", entityId: interviewId });
  return { ok: true };
}

// ---------------- العروض الوظيفية ----------------

const offerSchema = z.object({
  salary: z.coerce.number().int().min(1).max(10_000_000),
  currency: z.enum(["SAR", "USD", "AED", "EUR"]),
  startDate: z.iso.date().optional(),
  rangeReason: z.string().trim().max(1000).optional(),
  city: z.string().max(100).optional(),
});

/** فريق التوظيف يجهّز العرض كمسودة، ويمكن تعديله ما دام مسودة */
export async function saveOfferAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["offers.manage"], formData);
  const parsed = offerSchema.safeParse({
    salary: str(formData, "salary"),
    currency: str(formData, "currency"),
    startDate: str(formData, "startDate") || undefined,
    rangeReason: str(formData, "rangeReason") || undefined,
    city: str(formData, "city") || undefined,
  });
  if (!parsed.success) return { error: "offerInvalid" };
  const terms = {
    salary: parsed.data.salary,
    currency: parsed.data.currency,
    startDate: parsed.data.startDate ? new Date(`${parsed.data.startDate}T00:00:00Z`) : null,
  };
  const id = str(formData, "applicationId");
  const subject = { kind: "OFFER", applicationId: id } as const;
  let error = "notActive";
  let requestId: string | null = null;
  let isNew = false;
  const saved = await inTransaction(async (tx) => {
    // الوظيفة أولًا، فلا تتغير مدنها أثناء الحفظ. وقفل الطلب يمنع تعديل عرض يُعتمد أو يُرسل الآن
    await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = (SELECT "jobId" FROM "Application" WHERE "id" = ${id}) FOR SHARE`;
    await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${id} FOR UPDATE`;
    const app = await tx.application.findUnique({
      where: { id },
      select: { status: true, jobId: true, offer: true, job: { select: { ...offerJobSelect, hiringManagerId: true } } },
    });
    if (!app || app.status !== "ACTIVE") return false;
    // قبل بدء سلسلة الاعتماد، فلا ينتظر المعتمدون عرضًا لا يمكن إرساله
    if (await isOfferBlocked(tx, id, app.jobId)) {
      error = "requirementsMissing";
      return false;
    }
    // بعد رفض المتقدم للعرض أو انتهاء مهلته يمكن تجهيز عرض معدّل
    if (app.offer && app.offer.status !== "DRAFT" && app.offer.status !== "DECLINED" && !isOfferExpired(app.offer)) {
      error = "offerLocked";
      return false;
    }
    const cities = jobCities(app.job);
    const location = cities.length > 1 ? (parsed.data.city ?? null) : null;
    // ومدينة حُذفت بعد فتح النموذج لا تُهمل بصمت
    if (!isOfferCity(parsed.data.city ?? null, app.job)) {
      error = "offerCity";
      return false;
    }
    const facts = offerFacts(app.job, terms);
    // السبب للمتجاوز فقط، فلا يبقى بعد خفض الراتب
    const data = { ...terms, location, rangeReason: facts.aboveRange ? (parsed.data.rangeReason ?? null) : null };
    if (facts.aboveRange && !data.rangeReason) {
      error = "rangeReasonRequired";
      return false;
    }
    isNew = app.offer?.status !== "DRAFT";
    const unchanged =
      !isNew && app.offer!.salary === data.salary && app.offer!.currency === data.currency && app.offer!.startDate?.getTime() === data.startDate?.getTime() && app.offer!.rangeReason === data.rangeReason && app.offer!.location === data.location;
    if (unchanged && (await pendingApproval(subject, tx))) return true;

    const draft = { ...data, status: "DRAFT" as const, sentAt: null, expiresAt: null, respondedAt: null };
    await tx.offer.upsert({ where: { applicationId: id }, update: draft, create: { ...draft, applicationId: id } });
    const started = await startApproval(tx, subject, facts, app.job.hiringManagerId, user.id);
    if ("error" in started) {
      error = started.error;
      return false;
    }
    requestId = started.requestId;
    return true;
  });
  if (!saved) return { error };
  await logActivity({ actorId: user.id, action: "offer.saved", entityType: "Application", entityId: id });
  if (requestId) await notifyApprovalStep(requestId, "requested");
  // مرة واحدة عند تجهيز العرض، لا مع كل تعديل على المسودة
  else if (isNew && !can(user, "offers.approve")) await notifyApprovalNeeded("offer", id, user.id);
  refresh(id);
  return { ok: true };
}

/** اعتماد العرض وإرساله للمتقدم: لمدير التوظيف ومدير النظام فقط */
export async function sendOfferAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), ["offers.approve"], formData);
  const id = str(formData, "applicationId");
  const seen = version(formData);
  if (!seen) return { error: "offerChanged" };
  let error = "offerChanged";
  const sent = await inTransaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${id} FOR UPDATE`;
    const app = await tx.application.findUnique({ where: { id }, select: { jobId: true, offer: true, job: { select: offerJobSelect } } });
    if (!app?.offer) return false;
    if (await isOfferBlocked(tx, id, app.jobId)) {
      error = "requirementsMissing";
      return false;
    }
    if (!isOfferCity(app.offer.location, app.job)) {
      error = "offerCity";
      return false;
    }
    // عرض له سلسلة لا يرسله شخص واحد
    if ((await pendingApproval({ kind: "OFFER", applicationId: id }, tx)) || (await findPolicy("OFFER", offerFacts(app.job, app.offer), tx))) {
      error = "offerNeedsChain";
      return false;
    }
    // المدير يعتمد الشروط التي رآها بالضبط؛ أي تعديل بعدها يحتاج مراجعة جديدة
    return sendOffer(tx, id, seen);
  });
  refresh(id);
  if (!sent) return { error };
  await logActivity({ actorId: user.id, action: "offer.sent", entityType: "Application", entityId: id });
  await notifyOffer(id, "offer.sent");
  return { ok: true };
}

/** تمديد مهلة عرض أُرسل، بالشروط نفسها */
export async function extendOfferAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), OFFER_VIEWERS, formData);
  const id = str(formData, "applicationId");
  const extended = await extendOffer(user.id, id);
  refresh(id);
  return extended ? { ok: true } : { error: "offerNotExtended" };
}
