import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import type { CurrentUser } from "@/lib/dal";
import { lockCandidate } from "@/lib/interviews";
import { openJobsWhere } from "@/lib/jobs";
import { notifyTalentExpiring, notifyTalentInvite } from "@/lib/notify";
import { inTransaction } from "@/lib/transaction";
import type { Prisma } from "@/generated/prisma/client";
import type { TalentSource } from "@/generated/prisma/enums";

type Tx = Prisma.TransactionClient;

const DAY = 24 * 3600 * 1000;
/** دعوة واحدة لكل شخص خلال هذه المدة، من كل شركات المجموعة معًا */
export const INVITE_GAP_DAYS = 30;
/** رسالة التجديد وزر التمديد قبل الانتهاء بهذه المدة */
export const RENEW_DAYS = 30;
export const GROUP = "group";

export const liveConsent = (now = new Date()) => ({ endedAt: null, expiresAt: { gt: now } }) satisfies Prisma.TalentConsentWhereInput;

// ───────── المتقدم ─────────

export type PoolOption = { target: string; companyIds: string[]; name: string; months: number; text: string };

/** الموافقات القائمة، ومنها ما يمكن تمديده */
export function liveConsents(profileId: string) {
  return db.talentConsent.findMany({
    where: { profileId, ...liveConsent() },
    orderBy: { createdAt: "asc" },
    select: { id: true, companyId: true, companyIds: true, createdAt: true, expiresAt: true, company: { select: { nameAr: true, nameEn: true } } },
  });
}

export function addMonths(from: Date, months: number): Date {
  const to = new Date(from);
  to.setUTCMonth(to.getUTCMonth() + months);
  // 31 يناير وشهر واحد: آخر فبراير لا أول مارس
  if (to.getUTCDate() !== from.getUTCDate()) to.setUTCDate(0);
  return to;
}

/** تسجيل موافقة. موافقة المجموعة تحل محل موافقات الشركات، وموافقة الشركة لا تضيق موافقة قائمة للمجموعة */
export async function recordConsent(tx: Tx, profileId: string, option: PoolOption, source: "APPLICATION" | "ACCOUNT"): Promise<string | null> {
  await lockCandidate(tx, profileId);
  const now = new Date();
  const companyId = option.target === GROUP ? null : option.target;
  if (companyId && (await tx.talentConsent.count({ where: { profileId, companyId: null, companyIds: { has: companyId }, ...liveConsent(now) } }))) return null;
  const covered = { profileId, endedAt: null, ...(companyId ? { companyId } : {}) };
  const same = await tx.talentConsent.count({ where: { ...covered, companyId, expiresAt: { gt: now } } });
  await tx.talentConsent.updateMany({ where: covered, data: { endedAt: now, endReason: "REPLACED" } });
  const kind: TalentSource = source === "ACCOUNT" && same ? "RENEWAL" : source;
  const { id } = await tx.talentConsent.create({ data: { profileId, companyId, companyIds: option.companyIds, text: option.text, source: kind, createdAt: now, expiresAt: addMonths(now, option.months) }, select: { id: true } });
  return id;
}

/** إنهاء موافقة واحدة أو كل الموافقات. القفل نفسه في الدعوة، فلا تُرسل دعوة بعد السحب */
export async function endConsents(profileId: string, actorId: string | null, consentId?: string): Promise<void> {
  const ended = await db.$transaction(async (tx) => {
    await lockCandidate(tx, profileId);
    return tx.talentConsent.updateManyAndReturn({ where: { profileId, endedAt: null, ...(consentId ? { id: consentId } : {}) }, data: { endedAt: new Date(), endReason: "WITHDRAWN" }, select: { id: true } });
  });
  for (const { id } of ended) await logActivity({ actorId, action: "talent_pool.left", entityType: "TalentConsent", entityId: id });
}

// ───────── فريق التوظيف ─────────

/** الشركات التي يبحث لها الموظف: ضمن نطاقه وتستخدم بنك المواهب */
export async function poolCompanies(user: Pick<CurrentUser, "companyId">): Promise<string[]> {
  const rows = await db.company.findMany({ where: { archivedAt: null, talentPoolMonths: { gt: 0 }, ...(user.companyId ? { id: user.companyId } : {}) }, select: { id: true } });
  return rows.map((c) => c.id);
}

/** من سمّت موافقته القائمة إحدى هذه الشركات */
export function pooledWhere(companyIds: string[], now = new Date()): Prisma.CandidateProfileWhereInput {
  return {
    user: { isActive: true, role: "CANDIDATE" },
    talentConsents: { some: { ...liveConsent(now), companyIds: { hasSome: companyIds } } },
  };
}

/** سيرة شخص في بنك المواهب ضمن نطاق الموظف */
export async function isPooledResume(user: Pick<CurrentUser, "companyId">, resumeId: string): Promise<boolean> {
  return (await db.resume.count({ where: { id: resumeId, profile: pooledWhere(await poolCompanies(user)) } })) > 0;
}

/** وظيفة تقبل التقديم الآن وشركتها تستخدم بنك المواهب */
export const invitableJob = (): Prisma.JobWhereInput => ({ AND: [openJobsWhere(), { company: { archivedAt: null, talentPoolMonths: { gt: 0 } } }] });

export type InviteError = "jobClosed" | "left" | "applied" | "invited" | "tooSoon" | "mail";

/** دعوة شخص إلى التقديم على وظيفة. الشرط كله يُفحص بعد القفل، فلا تصل دعوتان ولا دعوة بعد السحب */
export async function inviteToApply(user: Pick<CurrentUser, "id">, profileId: string, jobId: string): Promise<{ error?: InviteError }> {
  const job = await db.job.findFirst({ where: { AND: [{ id: jobId }, invitableJob()] }, select: { id: true, companyId: true } });
  if (!job) return { error: "jobClosed" };
  let error: InviteError = "left";
  let inviteId = "";
  const done = await inTransaction(async (tx) => {
    await lockCandidate(tx, profileId);
    const now = new Date();
    if (!(await tx.candidateProfile.count({ where: { AND: [{ id: profileId }, pooledWhere([job.companyId], now)] } }))) return false;
    if (await tx.application.count({ where: { jobId, profileId } })) {
      error = "applied";
      return false;
    }
    const last = await tx.talentInvite.findMany({ where: { profileId, OR: [{ jobId }, { createdAt: { gt: new Date(now.getTime() - INVITE_GAP_DAYS * DAY) } }] }, select: { jobId: true } });
    if (last.length) {
      error = last.some((i) => i.jobId === jobId) ? "invited" : "tooSoon";
      return false;
    }
    ({ id: inviteId } = await tx.talentInvite.create({ data: { profileId, jobId, invitedById: user.id, createdAt: now }, select: { id: true } }));
    return true;
  });
  if (!done) return { error };
  if (!(await notifyTalentInvite(inviteId))) {
    // لم تصل، فلا تُحسب على صاحبها
    await db.talentInvite.deleteMany({ where: { id: inviteId } });
    return { error: "mail" };
  }
  await logActivity({ actorId: user.id, action: "talent_pool.invited", entityType: "CandidateProfile", entityId: profileId, metadata: { jobId } });
  return {};
}

// ───────── المهام اليومية ─────────

/** إنهاء ما انتهت مدته، ورسالة واحدة قبل الانتهاء بشهر. من لم يرد يخرج */
export async function maintainTalentPool(now = new Date()) {
  const expired = await db.talentConsent.updateMany({ where: { endedAt: null, expiresAt: { lte: now } }, data: { endedAt: now, endReason: "EXPIRED" } });
  // ما يتعذر تمديده لا يُسأل عنه: شركة أوقفته، أو مجموعة لم يبق فيها إلا شركة واحدة تستخدمه
  const using = await db.company.findMany({ where: { archivedAt: null, talentPoolMonths: { gt: 0 } }, select: { id: true } });
  const due = await db.talentConsent.findMany({
    where: {
      endedAt: null,
      remindedAt: null,
      expiresAt: { gt: now, lte: new Date(now.getTime() + RENEW_DAYS * DAY) },
      OR: [{ companyId: { in: using.map((c) => c.id) } }, ...(using.length > 1 ? [{ companyId: null }] : [])],
    },
    select: { id: true },
  });
  let reminded = 0;
  for (const { id } of due) {
    const claimed = await db.talentConsent.updateMany({ where: { id, remindedAt: null, endedAt: null }, data: { remindedAt: now } });
    if (claimed.count !== 1) continue;
    if (await notifyTalentExpiring(id)) reminded++;
    else await db.talentConsent.updateMany({ where: { id }, data: { remindedAt: null } });
  }
  return { expired: expired.count, reminded };
}
