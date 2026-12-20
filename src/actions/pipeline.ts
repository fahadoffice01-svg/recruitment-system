"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { REJECTION_REASONS, zonedLocalToUtc } from "@/lib/pipeline";
import { notifyInterview, notifyOfferSent, notifyRejected } from "@/lib/notify";
import { JOB_APPROVERS, JOB_EDITORS, STAFF_ROLES } from "@/lib/roles";
import { routing } from "@/i18n/routing";
import type { StageKind } from "@/generated/prisma/enums";

export type PipelineState = { error?: string; ok?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const str = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();

function refresh(applicationId: string) {
  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
  return applicationId;
}

async function activeApplication(id: string) {
  return db.application.findUnique({
    where: { id },
    select: { id: true, jobId: true, status: true, stageId: true, stage: { select: { kind: true } } },
  });
}

async function stageOfKind(jobId: string, kind: StageKind) {
  return db.pipelineStage.findFirst({ where: { jobId, kind }, orderBy: { order: "asc" }, select: { id: true } });
}

/** نقل مرشح إلى مرحلة أخرى في الوظيفة نفسها */
export async function moveStageAction(formData: FormData): Promise<PipelineState> {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || app.status !== "ACTIVE") return { error: "notActive" };

  const stage = await db.pipelineStage.findUnique({ where: { id: str(formData, "stageId") } });
  if (!stage || stage.jobId !== app.jobId) return { error: "invalidStage" };
  if (stage.id === app.stageId) return { ok: true };

  await db.application.update({
    where: { id: app.id },
    // الوصول إلى مرحلة التعيين يعني اكتمال التوظيف
    data: { stageId: stage.id, status: stage.kind === "HIRED" ? "HIRED" : "ACTIVE" },
  });
  await logActivity({
    actorId: user.id,
    action: stage.kind === "HIRED" ? "application.hired" : "application.stage_changed",
    entityType: "Application",
    entityId: app.id,
    metadata: { from: app.stageId, to: stage.id },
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
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || app.status !== "ACTIVE") return { error: "notActive" };
  const parsed = rejectSchema.safeParse({ reason: str(formData, "reason"), note: str(formData, "note") || undefined });
  if (!parsed.success) return { error: "reasonRequired" };
  const openInterviews = await db.interview.findMany({
    where: { applicationId: app.id, status: { in: ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] } },
    select: { id: true },
  });

  await db.$transaction(async (tx) => {
    await tx.application.update({
      where: { id: app.id },
      data: { status: "REJECTED", rejectionReason: parsed.data.reason },
    });
    if (parsed.data.note) {
      await tx.note.create({ data: { applicationId: app.id, authorId: user.id, body: parsed.data.note } });
    }
    // إلغاء المقابلات القادمة للطلب المرفوض
    await tx.interview.updateMany({
      where: { applicationId: app.id, status: { in: ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] } },
      data: { status: "CANCELLED" },
    });
  });
  await logActivity({
    actorId: user.id,
    action: "application.rejected",
    entityType: "Application",
    entityId: app.id,
    metadata: { reason: parsed.data.reason },
  });
  // المتقدم يتلقى رسالة رفض لطيفة، والمقيّمون يُبلَّغون بإلغاء مقابلاتهم
  await notifyRejected(app.id);
  for (const iv of openInterviews) await notifyInterview(iv.id, "interview.cancelled", { candidate: false });
  refresh(app.id);
  return { ok: true };
}

/** إعادة طلب مرفوض إلى المسار (لتصحيح رفض بالخطأ) */
export async function reopenApplicationAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || app.status !== "REJECTED") return;
  await db.application.update({ where: { id: app.id }, data: { status: "ACTIVE", rejectionReason: null } });
  await logActivity({ actorId: user.id, action: "application.reopened", entityType: "Application", entityId: app.id });
  refresh(app.id);
}

export async function rateAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
  const rating = Number(formData.get("rating"));
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return;
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app) return;
  await db.application.update({ where: { id: app.id }, data: { rating } });
  await logActivity({ actorId: user.id, action: "application.rated", entityType: "Application", entityId: app.id, metadata: { rating } });
  refresh(app.id);
}

export async function addNoteAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
  const body = str(formData, "body");
  if (body.length < 1 || body.length > 2000) return { error: "noteLength" };
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app) return { error: "notFound" };
  await db.note.create({ data: { applicationId: app.id, authorId: user.id, body } });
  refresh(app.id);
  return { ok: true };
}

export async function deleteNoteAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
  const note = await db.note.findUnique({ where: { id: str(formData, "noteId") } });
  // كل موظف يحذف ملاحظاته فقط
  if (!note || note.authorId !== user.id) return;
  await db.note.delete({ where: { id: note.id } });
  refresh(note.applicationId);
}

export async function addTagAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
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
  await requireRole(localeFrom(formData), JOB_EDITORS);
  const applicationId = str(formData, "applicationId");
  await db.tagOnApplication.deleteMany({ where: { applicationId, tagId: str(formData, "tagId") } });
  refresh(applicationId);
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

export async function scheduleInterviewAction(
  _prev: PipelineState,
  formData: FormData,
): Promise<PipelineState> {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
  const app = await activeApplication(str(formData, "applicationId"));
  if (!app || app.status !== "ACTIVE") return { error: "notActive" };

  const parsed = interviewSchema.safeParse({
    type: str(formData, "type"),
    scheduledAt: str(formData, "scheduledAt"),
    durationMinutes: str(formData, "durationMinutes"),
    location: str(formData, "location") || undefined,
    meetingUrl: str(formData, "meetingUrl") || undefined,
    interviewerIds: formData.getAll("interviewerIds").map(String),
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return { error: field === "interviewerIds" ? "interviewersRequired" : field === "meetingUrl" ? "meetingUrl" : field === "location" ? "placeRequired" : "invalidInput" };
  }
  const when = zonedLocalToUtc(parsed.data.scheduledAt);
  if (!when || when.getTime() < Date.now()) return { error: "pastDate" };

  // المقيّمون يجب أن يكونوا موظفين نشطين
  const interviewers = await db.user.findMany({
    where: { id: { in: parsed.data.interviewerIds }, isActive: true, role: { in: [...STAFF_ROLES] } },
    select: { id: true },
  });
  if (interviewers.length !== new Set(parsed.data.interviewerIds).size) return { error: "interviewersRequired" };

  const interview = await db.interview.create({
    data: {
      applicationId: app.id,
      type: parsed.data.type,
      scheduledAt: when,
      durationMinutes: parsed.data.durationMinutes,
      location: parsed.data.location,
      meetingUrl: parsed.data.meetingUrl,
      interviewers: { create: interviewers.map((i) => ({ userId: i.id })) },
    },
  });

  // إن كان المرشح في مرحلة فرز ننقله تلقائيًا إلى أول مرحلة مقابلات
  if (app.stage?.kind === "SCREENING" || !app.stageId) {
    const stage = await stageOfKind(app.jobId, "INTERVIEW");
    if (stage) await db.application.update({ where: { id: app.id }, data: { stageId: stage.id } });
  }
  await logActivity({ actorId: user.id, action: "interview.scheduled", entityType: "Interview", entityId: interview.id, metadata: { applicationId: app.id } });
  await notifyInterview(interview.id, "interview.scheduled");
  refresh(app.id);
  return { ok: true };
}

const INTERVIEW_TRANSITIONS = {
  complete: "COMPLETED",
  cancel: "CANCELLED",
  noShow: "NO_SHOW",
} as const;

export async function interviewStatusAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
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

/** تقييم المقابلة: للمقيّم المسند إليها فقط، وتقييم واحد لكل مقيّم يمكن تعديله */
export async function submitFeedbackAction(
  _prev: PipelineState,
  formData: FormData,
): Promise<PipelineState> {
  const user = await requireRole(localeFrom(formData), STAFF_ROLES);
  const interviewId = str(formData, "interviewId");
  const assigned = await db.interviewerOnInterview.findUnique({
    where: { interviewId_userId: { interviewId, userId: user.id } },
    include: { interview: { select: { status: true, applicationId: true } } },
  });
  if (!assigned || assigned.interview.status === "CANCELLED") return { error: "notAssigned" };

  const parsed = feedbackSchema.safeParse({
    rating: str(formData, "rating"),
    recommendation: str(formData, "recommendation"),
    strengths: str(formData, "strengths") || undefined,
    weaknesses: str(formData, "weaknesses") || undefined,
  });
  if (!parsed.success) return { error: "feedbackInvalid" };

  await db.interviewFeedback.upsert({
    where: { interviewId_interviewerId: { interviewId, interviewerId: user.id } },
    update: parsed.data,
    create: { ...parsed.data, interviewId, interviewerId: user.id },
  });
  await logActivity({ actorId: user.id, action: "interview.feedback", entityType: "Interview", entityId: interviewId });
  refresh(assigned.interview.applicationId);
  return { ok: true };
}

// ---------------- العروض الوظيفية ----------------

const offerSchema = z.object({
  salary: z.coerce.number().int().min(1).max(10_000_000),
  currency: z.enum(["SAR", "USD", "AED", "EUR"]),
  startDate: z.iso.date().optional(),
});

/** فريق التوظيف يجهّز العرض كمسودة، ويمكن تعديله ما دام مسودة */
export async function saveOfferAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireRole(localeFrom(formData), JOB_EDITORS);
  const app = await db.application.findUnique({
    where: { id: str(formData, "applicationId") },
    select: { id: true, status: true, offer: { select: { status: true } } },
  });
  if (!app || app.status !== "ACTIVE") return { error: "notActive" };
  // بعد رفض المتقدم للعرض يمكن تجهيز عرض معدّل
  if (app.offer && app.offer.status !== "DRAFT" && app.offer.status !== "DECLINED") return { error: "offerLocked" };

  const parsed = offerSchema.safeParse({
    salary: str(formData, "salary"),
    currency: str(formData, "currency"),
    startDate: str(formData, "startDate") || undefined,
  });
  if (!parsed.success) return { error: "offerInvalid" };
  const data = {
    salary: parsed.data.salary,
    currency: parsed.data.currency,
    startDate: parsed.data.startDate ? new Date(`${parsed.data.startDate}T00:00:00Z`) : null,
  };
  await db.offer.upsert({
    where: { applicationId: app.id },
    update: { ...data, status: "DRAFT", sentAt: null, respondedAt: null },
    create: { ...data, applicationId: app.id },
  });
  await logActivity({ actorId: user.id, action: "offer.saved", entityType: "Application", entityId: app.id });
  refresh(app.id);
  return { ok: true };
}

/** اعتماد العرض وإرساله للمتقدم: لمدير التوظيف ومدير النظام فقط */
export async function sendOfferAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), JOB_APPROVERS);
  const offer = await db.offer.findUnique({
    where: { applicationId: str(formData, "applicationId") },
    include: { application: { select: { id: true, jobId: true, status: true } } },
  });
  if (!offer || offer.status !== "DRAFT" || offer.application.status !== "ACTIVE") return;
  const stage = await stageOfKind(offer.application.jobId, "OFFER");
  await db.$transaction([
    db.offer.update({ where: { id: offer.id }, data: { status: "SENT", sentAt: new Date() } }),
    ...(stage ? [db.application.update({ where: { id: offer.application.id }, data: { stageId: stage.id } })] : []),
  ]);
  await logActivity({ actorId: user.id, action: "offer.sent", entityType: "Application", entityId: offer.application.id });
  await notifyOfferSent(offer.application.id);
  refresh(offer.application.id);
}
