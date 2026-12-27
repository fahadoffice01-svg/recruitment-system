import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import type { CurrentUser } from "@/lib/dal";
import { notifyDocumentRejected } from "@/lib/notify";
import { detectDocumentType } from "@/lib/requirement-rules";
import { answerableOffer } from "@/lib/offers";
import { MAX_RESUME_BYTES, safeFileName } from "@/lib/resume";
import { can } from "@/lib/roles";
import { deleteObjects, putObject } from "@/lib/storage";
import { inTransaction } from "@/lib/transaction";
import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

/** أيام بقاء مستندات المتقدم بعد رفض طلبه أو سحبه. فارغ يعني أنها تبقى حتى حذف الطلب */
export function documentRetentionDays(): number | null {
  const days = Number(process.env.DOCUMENT_RETENTION_DAYS || 30);
  return Number.isFinite(days) && days > 0 ? days : null;
}

/** شهور بقاء الطلبات المرفوضة والمنسحبة، وnull يعني بلا حذف تلقائي */
export function retentionMonths(): number | null {
  const months = Number(process.env.RETENTION_MONTHS || 12);
  return Number.isFinite(months) && months > 0 ? months : null;
}

/** هل بقي بند إلزامي غير مكتمل في المراحل التي تسبق هذا الترتيب؟ تُستدعى والطلب مقفل */
export async function hasMissingBefore(tx: Tx, applicationId: string, jobId: string, order: number): Promise<boolean> {
  const missing = await tx.stageRequirement.findFirst({
    where: { mandatory: true, stage: { jobId, order: { lt: order } }, items: { none: { applicationId, status: { in: ["ACCEPTED", "WAIVED"] } } } },
    select: { id: true },
  });
  return !!missing;
}

/** العرض لا يُجهّز ولا يُرسل قبل اكتمال متطلبات ما قبله */
export async function isOfferBlocked(tx: Tx, applicationId: string, jobId: string): Promise<boolean> {
  const stage = await tx.pipelineStage.findFirst({ where: { jobId, kind: "OFFER" }, orderBy: { order: "asc" }, select: { order: true } });
  return hasMissingBefore(tx, applicationId, jobId, stage?.order ?? Number.MAX_SAFE_INTEGER);
}

export type UploadError = "documentMissing" | "documentTooLarge" | "documentType" | "documentClosed";

/** مستند يرفعه المتقدم لبند بلغ مرحلته. الملف الجديد يحل محل السابق، والمقبول لا يُستبدل */
export async function uploadDocument(user: { id: string; profileId: string }, applicationId: string, requirementId: string, file: File | null): Promise<{ error?: UploadError }> {
  if (!(file instanceof File) || file.size === 0) return { error: "documentMissing" };
  if (file.size > MAX_RESUME_BYTES) return { error: "documentTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectDocumentType(bytes);
  if (!type) return { error: "documentType" };

  const open = async (tx: Tx) => {
    const app = await tx.application.findFirst({ where: { id: applicationId, profileId: user.profileId, status: "ACTIVE" }, select: { jobId: true, stage: { select: { order: true } } } });
    if (!app) return null;
    const requirement = await tx.stageRequirement.findFirst({
      where: { id: requirementId, type: "DOCUMENT", stage: { jobId: app.jobId, order: { lte: app.stage?.order ?? 0 } } },
      select: { id: true, items: { where: { applicationId }, select: { status: true, storageKey: true } } },
    });
    const item = requirement?.items[0];
    return !requirement || item?.status === "ACCEPTED" || item?.status === "WAIVED" ? null : { previous: item?.storageKey ?? null };
  };
  // الفحص قبل الرفع يمنع ملء التخزين بملفات لا مكان لها
  if (!(await open(db))) return { error: "documentClosed" };

  const storageKey = `${user.profileId}/documents/${randomUUID()}.${type.ext}`;
  await putObject(storageKey, bytes, type.mime);
  const data = { status: "SUBMITTED" as const, comment: null, decidedById: null, decidedAt: null, fileName: safeFileName(file.name, `document.${type.ext}`), storageKey, mimeType: type.mime, sizeBytes: file.size };
  let previous: string | null = null;
  let saved = false;
  try {
    saved = await inTransaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
      const current = await open(tx);
      if (!current) return false;
      previous = current.previous;
      await tx.applicationRequirement.upsert({
        where: { applicationId_requirementId: { applicationId, requirementId } },
        update: data,
        create: { ...data, applicationId, requirementId },
      });
      return true;
    });
  } finally {
    // لا يبقى في التخزين ملف لا يشير إليه سجل
    if (!saved) await deleteObjects([storageKey]);
  }
  if (!saved) return { error: "documentClosed" };
  // المستند الجديد حُفظ، فلا يظهر للمتقدم خطأ بسبب حذف القديم
  if (previous) await deleteObjects([previous]).catch((error) => console.error("[documents] old file not deleted", previous, error));
  await logActivity({ actorId: user.id, action: "document.uploaded", entityType: "Application", entityId: applicationId, metadata: { requirementId } });
  return {};
}

export const REQUIREMENT_DECISIONS = ["accept", "reject", "waive", "reopen"] as const;
export type RequirementDecision = (typeof REQUIREMENT_DECISIONS)[number];
export type RequirementError = "requirementChanged" | "requirementReason" | "waiveNeedsManager" | "requirementOfferSent";

/** قرار فريق التوظيف في بند. seen نسخة السجل التي رآها، فلا يُقبل ملف استُبدل بعد فتح الصفحة */
export async function decideRequirement(user: CurrentUser, applicationId: string, requirementId: string, decision: RequirementDecision, reason: string, seen: string): Promise<{ error?: RequirementError }> {
  if (decision === "waive" && !can(user, "offers.approve")) return { error: "waiveNeedsManager" };
  if ((decision === "reject" || decision === "waive") && (reason.length < 3 || reason.length > 500)) return { error: "requirementReason" };
  const comment = decision === "reject" || decision === "waive" ? reason : null;
  let name = "";
  let error: RequirementError = "requirementChanged";
  const done = await inTransaction(async (tx) => {
    // القفل نفسه في رفع المستند ونقل المرحلة وإرسال العرض
    await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
    const app = await tx.application.findFirst({ where: { id: applicationId, status: "ACTIVE" }, select: { jobId: true } });
    const requirement = app && (await tx.stageRequirement.findFirst({ where: { id: requirementId, stage: { jobId: app.jobId } }, include: { items: { where: { applicationId } } } }));
    if (!requirement) return false;
    const item = requirement.items[0];
    if ((item?.updatedAt.toISOString() ?? "") !== seen) return false;
    name = requirement.nameEn;

    const settled = item?.status === "ACCEPTED" || item?.status === "WAIVED";
    const isDocument = requirement.type === "DOCUMENT";
    if (decision === "reopen") {
      if (!settled) return false;
      // المتقدم قد يقبل العرض في أي لحظة، فلا يُفتح بند بعد إرساله
      if (await tx.offer.count({ where: { applicationId, ...answerableOffer() } })) {
        error = "requirementOfferSent";
        return false;
      }
      if (item.storageKey) await tx.applicationRequirement.update({ where: { id: item.id }, data: { status: "SUBMITTED", comment: null, decidedById: null, decidedAt: null } });
      else await tx.applicationRequirement.delete({ where: { id: item.id } });
      return true;
    }
    if (decision === "accept" && (isDocument ? item?.status !== "SUBMITTED" || !item.storageKey : settled)) return false;
    if (decision === "reject" && (!isDocument || item?.status !== "SUBMITTED")) return false;
    if (decision === "waive" && settled) return false;
    const data = { status: ({ accept: "ACCEPTED", reject: "REJECTED", waive: "WAIVED" } as const)[decision], comment, decidedById: user.id, decidedAt: new Date() };
    await tx.applicationRequirement.upsert({ where: { applicationId_requirementId: { applicationId, requirementId } }, update: data, create: { ...data, applicationId, requirementId } });
    return true;
  });
  if (!done) return { error };
  const action = ({ accept: "accepted", reject: "rejected", waive: "waived", reopen: "reopened" } as const)[decision];
  await logActivity({ actorId: user.id, action: `requirement.${action}`, entityType: "Application", entityId: applicationId, metadata: { requirement: name } });
  if (decision === "reject") await notifyDocumentRejected(applicationId, requirementId);
  return {};
}

/** حذف مستندات الطلبات المرفوضة والمنسحبة بعد مدتها. يبقى قرار القبول أو الاستثناء دون الملف، ويُطلب غيره من جديد إن أُعيد الطلب */
export async function purgeDocuments(now: Date): Promise<number> {
  const days = documentRetentionDays();
  if (!days) return 0;
  const closed = { status: { in: ["REJECTED", "WITHDRAWN"] }, closedAt: { lt: new Date(now.getTime() - days * 86_400_000) } } satisfies Prisma.ApplicationWhereInput;
  const apps = await db.application.findMany({ where: { ...closed, requirements: { some: { storageKey: { not: null } } } }, select: { id: true } });
  let purged = 0;
  for (const { id } of apps) {
    const keys = await db.$transaction(async (tx) => {
      // قد يعيد زميل الطلب إلى المسار الآن
      await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${id} FOR UPDATE`;
      if (!(await tx.application.count({ where: { id, ...closed } }))) return [];
      const files = await tx.applicationRequirement.findMany({ where: { applicationId: id, storageKey: { not: null } }, select: { storageKey: true } });
      // الملف قبل السجل: إن تعطل التخزين تراجعت المعاملة وأُعيدت المحاولة في اليوم التالي
      await deleteObjects(files.map((f) => f.storageKey!));
      await tx.applicationRequirement.deleteMany({ where: { applicationId: id, status: { in: ["SUBMITTED", "REJECTED"] } } });
      await tx.applicationRequirement.updateMany({ where: { applicationId: id }, data: { storageKey: null, fileName: null, mimeType: null, sizeBytes: null } });
      return files;
    });
    purged += keys.length;
  }
  return purged;
}
