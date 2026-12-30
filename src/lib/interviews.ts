import "server-only";
import { db } from "@/lib/db";
import { loadHolidays, loadHours } from "@/lib/company-settings";
import { logActivity } from "@/lib/activity";
import { markReviewHandled } from "@/lib/manager-review";
import { notifyInterview, notifyInterviewChanged, notifyInvite } from "@/lib/notify";
import { MIN_NOTICE_MS, commonSlots, overlaps, type Person, type Range } from "@/lib/slots";
import { endOfZonedDay, zonedDay } from "@/lib/zoned-time";
import { hasMissingBefore } from "@/lib/requirements";
import { MAX_WALK_DAYS } from "@/lib/holidays";
import { inTransaction } from "@/lib/transaction";
import type { Prisma } from "@/generated/prisma/client";
import type { InterviewType } from "@/generated/prisma/enums";

type Tx = Prisma.TransactionClient;

export const OPEN_INTERVIEW = ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] as const;

/** ما يُلغى عند رفض المرشح أو انسحابه. مقابلة مضى موعدها تمت، فلا تُلغى ولا يصل عنها بريد */
export const cancellable = (now = new Date()) =>
  ({ status: { in: [...OPEN_INTERVIEW] }, OR: [{ scheduledAt: { gt: now } }, { status: "RESCHEDULE_REQUESTED" }] }) satisfies Prisma.InterviewWhereInput;
/** أطول مقابلة يقبلها النموذج، لجلب ما بدأ قبل الفترة وما زال قائمًا */
const LONGEST_MS = 480 * 60_000;
/** المقابلة المحجوزة قبل انتهاء دعوتها بقليل تبقى لها مواعيد عند التغيير */
const CHANGE_WINDOW_DAYS = 14;

/**
 * ترتيب الأقفال واحد في كل المسارات: المتقدم، ثم الطلب، ثم المقابلة أو الدعوة، ثم المقيّمون.
 * قفل المتقدم يمنع حجز موعدين له في اللحظة نفسها من وظيفتين.
 */
export async function lockCandidate(tx: Tx, profileId: string) {
  await tx.$queryRaw`SELECT "id" FROM "CandidateProfile" WHERE "id" = ${profileId} FOR NO KEY UPDATE`;
}

/** قفل المقيّمين بترتيب ثابت، فلا يُحجز لأحدهم موعدان في اللحظة نفسها */
export async function lockInterviewers(tx: Tx, userIds: string[]) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ANY(${userIds}) ORDER BY "id" FOR NO KEY UPDATE`;
}

/** ما يشغل كل مقيّم والمتقدم نفسه خلال فترة: المقابلات القائمة وأوقات الانشغال */
async function loadBusy(client: Tx, userIds: string[], profileId: string, range: Range, excludeInterviewId?: string) {
  const [interviews, busyTimes] = await Promise.all([
    client.interview.findMany({
      where: {
        ...(excludeInterviewId ? { id: { not: excludeInterviewId } } : {}),
        status: { in: [...OPEN_INTERVIEW] },
        scheduledAt: { gte: new Date(range.start.getTime() - LONGEST_MS), lt: range.end },
        application: { status: "ACTIVE" },
        OR: [{ interviewers: { some: { userId: { in: userIds } } } }, { application: { profileId } }],
      },
      select: { scheduledAt: true, durationMinutes: true, interviewers: { select: { userId: true } }, application: { select: { profileId: true } } },
    }),
    client.busyTime.findMany({ where: { userId: { in: userIds }, startsAt: { lt: range.end }, endsAt: { gt: range.start } } }),
  ]);
  const taken = interviews.map((i) => ({
    range: { start: i.scheduledAt, end: new Date(i.scheduledAt.getTime() + i.durationMinutes * 60_000) },
    userIds: i.interviewers.map((x) => x.userId),
    candidate: i.application.profileId === profileId,
  }));
  return {
    of: (userId: string): Range[] => [
      ...taken.filter((x) => x.userIds.includes(userId)).map((x) => x.range),
      ...busyTimes.filter((b) => b.userId === userId).map((b) => ({ start: b.startsAt, end: b.endsAt })),
    ],
    candidate: taken.filter((x) => x.candidate).map((x) => x.range),
  };
}

/** companyId: شركة الوظيفة، فلا موعد في إجازتها ولا في إجازة شركة أحد المقيّمين */
export type SlotRequest = { companyId: string; interviewerIds: string[]; profileId: string; durationMinutes: number; until: Date; excludeInterviewId?: string };

/** المواعيد المتاحة الآن لكل المقيّمين معًا وللمتقدم. مقيّم معطّل يعني لا مواعيد، فيختار الأخصائي غيره */
export async function availableSlots(request: SlotRequest, client: Tx = db, now = new Date()): Promise<Date[]> {
  const { companyId, interviewerIds, profileId, durationMinutes, until, excludeInterviewId } = request;
  const from = new Date(now.getTime() + MIN_NOTICE_MS);
  if (!interviewerIds.length || until <= from) return [];
  const [users, busy] = await Promise.all([
    client.user.findMany({ where: { id: { in: interviewerIds }, isActive: true }, select: { id: true, companyId: true, customAvailability: true, availability: true } }),
    loadBusy(client, interviewerIds, profileId, { start: from, end: until }, excludeInterviewId),
  ]);
  if (users.length !== new Set(interviewerIds).size) return [];
  const companyIds = [companyId, ...users.map((u) => u.companyId)];
  const [hoursOf, holidays] = [await loadHours(companyIds, client), await loadHolidays(client)];
  const people: Person[] = users.map((u) => ({ windows: u.customAvailability ? u.availability : hoursOf(u.companyId).hours, busy: busy.of(u.id) }));
  people[0].busy.push(...busy.candidate);
  return commonSlots({ from, until, durationMinutes, people, closed: (day) => !!holidays.on(companyIds, day) });
}

/** من ينشغل في موعد يحدده الأخصائي: أسماء المقيّمين، وcandidate إن كان المتقدم نفسه مشغولًا. والإجازة إن أُعطيت شركة الوظيفة */
export async function findConflicts(tx: Tx, { companyId, interviewerIds, profileId, start, durationMinutes, excludeInterviewId }: { companyId?: string; interviewerIds: string[]; profileId: string; start: Date; durationMinutes: number; excludeInterviewId?: string }) {
  const range = { start, end: new Date(start.getTime() + durationMinutes * 60_000) };
  const busy = await loadBusy(tx, interviewerIds, profileId, range, excludeInterviewId);
  const ids = interviewerIds.filter((id) => busy.of(id).some((b) => overlaps(range, b)));
  const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { name: true, email: true } }) : [];
  let holiday;
  if (companyId) {
    const staff = await tx.user.findMany({ where: { id: { in: interviewerIds } }, select: { companyId: true } });
    holiday = (await loadHolidays(tx)).on([companyId, ...staff.map((u) => u.companyId)], zonedDay(start));
  }
  return { holiday, names: users.map((u) => u.name ?? u.email), candidate: busy.candidate.some((b) => overlaps(range, b)) };
}

/** المرشح في مرحلة مراجعة ينتقل إلى مرحلة المقابلات التالية لها، ولا يعود إلى مرحلة سابقة */
export async function enterInterviewStage(tx: Tx, applicationId: string, actorId: string) {
  const app = await tx.application.findUniqueOrThrow({ where: { id: applicationId }, select: { jobId: true, stageId: true, stage: { select: { kind: true, order: true } } } });
  if (app.stageId && app.stage?.kind !== "SCREENING") return;
  const stage = await tx.pipelineStage.findFirst({
    where: { jobId: app.jobId, kind: "INTERVIEW", order: { gt: app.stage?.order ?? -1 } },
    orderBy: { order: "asc" },
    select: { id: true, order: true },
  });
  // الموعد يبقى محجوزًا، والمرشح في مرحلته حتى تكتمل متطلباتها
  if (!stage || (await hasMissingBefore(tx, applicationId, app.jobId, stage.order))) return;
  await tx.application.update({ where: { id: applicationId }, data: { stageId: stage.id, stageEnteredAt: new Date() } });
  // مدة كل مرحلة في تقرير الوظيفة تُحسب من السجل
  await tx.activityLog.create({ data: { actorId, action: "application.stage_changed", entityType: "Application", entityId: applicationId, metadata: { from: app.stageId, to: stage.id } } });
}

/** دعوة لم تُحجز ينتهي دورها عند دعوة جديدة، أو جدولة يدوية، أو الانتقال إلى العرض */
export const closeInvites = (tx: Tx, applicationId: string) =>
  tx.interviewInvite.updateMany({ where: { applicationId, status: { in: ["OPEN", "EXPIRED"] } }, data: { status: "CANCELLED" } });

export type InviteInput = { type: InterviewType; durationMinutes: number; location?: string; meetingUrl?: string; interviewerIds: string[]; until: Date; expiresAt: Date };

const later = (now: Date, days: number) => new Date(now.getTime() + days * 86_400_000);

/** نهاية فترة من الأيام. أيام الإجازات لا تُحسب منها، وإلا لم يبق في العيد موعد يُعرض */
async function endOfRange(companyId: string, days: number, now: Date, client: Tx) {
  const closed = (await loadHolidays(client)).closed(companyId);
  let last = days;
  for (let n = 1; n <= last && n < MAX_WALK_DAYS; n++) if (closed(zonedDay(later(now, n)))) last++;
  return endOfZonedDay(zonedDay(later(now, last)))!;
}

/** آخر يوم يُعرض، وآخر وقت للاختيار */
export async function inviteWindow(companyId: string, rangeDays: number, deadlineDays: number, now = new Date(), client: Tx = db) {
  return { until: await endOfRange(companyId, rangeDays, now, client), expiresAt: later(now, Math.min(deadlineDays, rangeDays)) };
}

/** إنشاء الدعوة داخل معاملة. على المستدعي التراجع عند الخطأ، وإرسال البريد بعد نجاحها */
export async function createInviteIn(tx: Tx, actorId: string | null, applicationId: string, { interviewerIds, ...input }: InviteInput): Promise<{ inviteId: string } | { error: "notActive" | "noSlots" }> {
  await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
  const app = await tx.application.findFirst({ where: { id: applicationId, status: "ACTIVE" }, select: { profileId: true, job: { select: { companyId: true } } } });
  if (!app) return { error: "notActive" };
  if (!(await availableSlots({ companyId: app.job.companyId, interviewerIds, profileId: app.profileId, durationMinutes: input.durationMinutes, until: input.until }, tx)).length) return { error: "noSlots" };
  await closeInvites(tx, applicationId);
  const invite = await tx.interviewInvite.create({ data: { ...input, applicationId, createdById: actorId, interviewers: { create: interviewerIds.map((userId) => ({ userId })) } } });
  await markReviewHandled(applicationId, tx);
  return { inviteId: invite.id };
}

export async function createInvite(actorId: string, applicationId: string, input: InviteInput): Promise<{ error?: "notActive" | "noSlots" }> {
  const result = await db.$transaction((tx) => createInviteIn(tx, actorId, applicationId, input));
  if ("error" in result) return result;
  await logActivity({ actorId, action: "interview.invited", entityType: "Application", entityId: applicationId });
  await notifyInvite(result.inviteId, "interview.invite");
  return {};
}

export type BookingError = "inviteClosed" | "slotTaken";

/** يحجز المتقدم موعدًا من دعوته. القفل ثم إعادة حساب المواعيد يمنعان حجزين للموعد نفسه */
export async function bookSlot(user: { id: string; profileId: string }, inviteId: string, start: Date): Promise<{ error?: BookingError }> {
  let error: BookingError = "inviteClosed";
  let interviewId = "";
  let applicationId = "";
  const booked = await inTransaction(async (tx) => {
    const found = await tx.interviewInvite.findFirst({ where: { id: inviteId, application: { profileId: user.profileId } }, select: { applicationId: true, application: { select: { job: { select: { companyId: true } } } } } });
    if (!found) return false;
    applicationId = found.applicationId;
    await lockCandidate(tx, user.profileId);
    await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
    // الحجز يأخذ الدعوة قبل حساب المواعيد، فلا تُلغى أو تنتهي أثناءه
    const claimed = await tx.interviewInvite.updateMany({ where: { id: inviteId, status: "OPEN", expiresAt: { gt: new Date() }, application: { status: "ACTIVE" } }, data: { status: "BOOKED" } });
    if (claimed.count !== 1) return false;
    const invite = await tx.interviewInvite.findUniqueOrThrow({ where: { id: inviteId }, include: { interviewers: { select: { userId: true } } } });
    const interviewerIds = invite.interviewers.map((i) => i.userId);
    await lockInterviewers(tx, interviewerIds);
    error = "slotTaken";
    const slots = await availableSlots({ companyId: found.application.job.companyId, interviewerIds, profileId: user.profileId, durationMinutes: invite.durationMinutes, until: invite.until }, tx);
    if (!slots.some((s) => s.getTime() === start.getTime())) return false;
    const interview = await tx.interview.create({
      data: {
        applicationId,
        type: invite.type,
        scheduledAt: start,
        durationMinutes: invite.durationMinutes,
        location: invite.location,
        meetingUrl: invite.meetingUrl,
        status: "CONFIRMED",
        interviewers: { create: interviewerIds.map((userId) => ({ userId })) },
      },
    });
    interviewId = interview.id;
    await tx.interviewInvite.update({ where: { id: inviteId }, data: { interviewId } });
    await enterInterviewStage(tx, applicationId, user.id);
    return true;
  });
  if (!booked) return { error };
  await logActivity({ actorId: user.id, action: "interview.booked", entityType: "Interview", entityId: interviewId });
  await notifyInterview(interviewId, "interview.scheduled");
  return {};
}

/** مقابلة حجزها المتقدم بنفسه ولم يغيّر موعدها بعد، وباقٍ عليها أكثر من يوم */
export function changeableWhere(profileId: string, now = new Date()): Prisma.InterviewWhereInput {
  return {
    application: { profileId, status: "ACTIVE" },
    status: { in: ["SCHEDULED", "CONFIRMED"] },
    scheduledAt: { gt: new Date(now.getTime() + MIN_NOTICE_MS) },
    invite: { status: "BOOKED", changedAt: null },
  };
}

type Changeable = { id: string; durationMinutes: number; interviewers: { userId: string }[]; invite: { until: Date } | null; application: { job: { companyId: string } } };

export async function changeSlots(interview: Changeable, profileId: string, client: Tx = db, now = new Date()) {
  const { companyId } = interview.application.job;
  const until = new Date(Math.max(interview.invite?.until.getTime() ?? 0, (await endOfRange(companyId, CHANGE_WINDOW_DAYS, now, client)).getTime()));
  const interviewerIds = interview.interviewers.map((i) => i.userId);
  return availableSlots({ companyId, interviewerIds, profileId, durationMinutes: interview.durationMinutes, until, excludeInterviewId: interview.id }, client, now);
}

export async function changeSlot(user: { id: string; profileId: string }, interviewId: string, start: Date): Promise<{ error?: BookingError }> {
  let error: BookingError = "inviteClosed";
  let previous = { start, durationMinutes: 0 };
  const changed = await inTransaction(async (tx) => {
    await lockCandidate(tx, user.profileId);
    await tx.$queryRaw`SELECT "id" FROM "Interview" WHERE "id" = ${interviewId} FOR UPDATE`;
    const interview = await tx.interview.findFirst({ where: { AND: [{ id: interviewId }, changeableWhere(user.profileId)] }, include: { interviewers: { select: { userId: true } }, invite: true, application: { select: { job: { select: { companyId: true } } } } } });
    if (!interview) return false;
    await lockInterviewers(tx, interview.interviewers.map((i) => i.userId));
    error = "slotTaken";
    const slots = await changeSlots(interview, user.profileId, tx);
    if (start.getTime() === interview.scheduledAt.getTime() || !slots.some((s) => s.getTime() === start.getTime())) return false;
    previous = { start: interview.scheduledAt, durationMinutes: interview.durationMinutes };
    await tx.interview.update({ where: { id: interviewId }, data: { scheduledAt: start, status: "CONFIRMED", candidateNote: null, reminderSentAt: null } });
    await tx.interviewInvite.update({ where: { id: interview.invite!.id }, data: { changedAt: new Date() } });
    return true;
  });
  if (!changed) return { error };
  await logActivity({ actorId: user.id, action: "interview.changed", entityType: "Interview", entityId: interviewId });
  await notifyInterviewChanged(interviewId, { detailsChanged: true, added: [], removed: [], previous });
  return {};
}

/** تذكير واحد قبل انتهاء الدعوة بيوم، ثم إنهاؤها وتنبيه من أرسلها. المتقدم لا يُرفض */
export async function processInvites(now = new Date()) {
  const active = { status: "OPEN", application: { status: "ACTIVE" } } satisfies Prisma.InterviewInviteWhereInput;
  const day = 86_400_000;
  const due = await db.interviewInvite.findMany({
    where: { ...active, reminderSentAt: null, createdAt: { lt: new Date(now.getTime() - day) }, expiresAt: { gt: now, lte: new Date(now.getTime() + day) } },
    select: { id: true },
  });
  for (const { id } of due) {
    const claimed = await db.interviewInvite.updateMany({ where: { id, status: "OPEN", reminderSentAt: null }, data: { reminderSentAt: now } });
    if (claimed.count === 1) await notifyInvite(id, "interview.invite_reminder");
  }
  const over = await db.interviewInvite.findMany({ where: { ...active, expiresAt: { lte: now } }, select: { id: true } });
  for (const { id } of over) {
    const claimed = await db.interviewInvite.updateMany({ where: { id, status: "OPEN" }, data: { status: "EXPIRED" } });
    if (claimed.count === 1) await notifyInvite(id, "interview.invite_expired");
  }
}
