"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { logActivity } from "@/lib/activity";
import { requireCandidate, requireRole } from "@/lib/dal";
import { MAX_EXTENSION_DAYS, MAX_OPEN, canClose, canExtend, dueDate, endOfDayAfter, isReceivedDay } from "@/lib/data-request-rules";
import { zonedDay } from "@/lib/zoned-time";
import { cleared } from "@/lib/data-requests";
import { db } from "@/lib/db";
import { lockCandidate } from "@/lib/interviews";
import { notifyDataRequestCandidate, notifyDataRequestStaff } from "@/lib/notify";
import { allowHit } from "@/lib/rate-limit";
import { closeRequestSchema, dataRequestSchema, extendRequestSchema, externalRequestSchema } from "@/lib/validation";
import { routing } from "@/i18n/routing";

export type RequestState = { error?: "invalid" | "tooMany" | "received" | "changed" | "unverified" | "late" | "assignee" | "limit"; ok?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}
// النموذج يرسل السطر الجديد حرفين، والمتصفح يعدّه حرفًا في الحد الأعلى
const fields = (formData: FormData) => Object.fromEntries([...formData].map(([key, value]) => [key, typeof value === "string" ? value.replace(/\r\n/g, "\n") : value]));
const requireAdmin = (formData: FormData) => requireRole(localeFrom(formData), ["ADMIN"]);

function refresh() {
  revalidatePath("/[locale]/dashboard/data-requests", "page");
  revalidatePath("/[locale]/account", "layout");
}

/** الصفحة تتحدث مع الخطأ، فتنجح المحاولة التالية ويبقى ما كُتب */
function changed(): RequestState {
  refresh();
  return { error: "changed" };
}

const log = (actorId: string, action: string, entityId: string, metadata?: Record<string, string>) => logActivity({ actorId, action: `data_request.${action}`, entityType: "DataRequest", entityId, metadata });

// ───────── المتقدم ─────────

export async function submitRequestAction(_prev: RequestState, formData: FormData): Promise<RequestState> {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const parsed = dataRequestSchema.safeParse(fields(formData));
  if (!parsed.success) return { error: "invalid" };
  if (!allowHit(`data-request:${user.id}`, 10, 24 * 3600 * 1000)) return { error: "limit" };
  const now = new Date();
  const request = await db.$transaction(async (tx) => {
    await lockCandidate(tx, profile.id);
    if ((await tx.dataRequest.count({ where: { profileId: profile.id, outcome: null } })) >= MAX_OPEN) return null;
    // دخل بحسابه، فهويته معروفة
    return tx.dataRequest.create({ data: { ...parsed.data, channel: "ACCOUNT", profileId: profile.id, receivedAt: now, verifiedAt: now, dueAt: dueDate(zonedDay(now)) }, select: { id: true } });
  });
  if (!request) return { error: "tooMany" };
  await log(user.id, "submitted", request.id);
  await notifyDataRequestStaff(request.id, "data_request.received");
  refresh();
  return { ok: true };
}

export async function withdrawRequestAction(formData: FormData) {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const id = String(formData.get("requestId") ?? "");
  const { count } = await db.dataRequest.updateMany({ where: { id, profileId: profile.id, outcome: null }, data: { outcome: "WITHDRAWN", closedAt: new Date() } });
  if (count) await log(user.id, "withdrawn", id);
  refresh();
}

// ───────── مدير النظام ─────────

/** تسجيل طلب وصل بالبريد أو الهاتف أو حضوريًا. المهلة من يوم وصوله */
export async function recordRequestAction(_prev: RequestState, formData: FormData): Promise<RequestState> {
  const admin = await requireAdmin(formData);
  const parsed = externalRequestSchema.safeParse(fields(formData));
  if (!parsed.success) return { error: "invalid" };
  const { received, ...data } = parsed.data;
  if (!isReceivedDay(received, new Date())) return { error: "received" };
  const { id } = await db.dataRequest.create({ data: { ...data, receivedAt: endOfDayAfter(received, 0), dueAt: dueDate(received), assigneeId: admin.id }, select: { id: true } });
  await log(admin.id, "recorded", id, { channel: data.channel, received });
  refresh();
  return { ok: true };
}

/** الطلب كما رآه المدير في صفحته، أو null إن تغيّر بعدها */
async function seenRequest(formData: FormData) {
  const version = new Date(String(formData.get("version") ?? ""));
  if (Number.isNaN(version.getTime())) return null;
  return db.dataRequest.findFirst({ where: { id: String(formData.get("requestId") ?? ""), updatedAt: version, outcome: null } });
}

const save = async (request: { id: string; updatedAt: Date }, data: Parameters<typeof db.dataRequest.updateMany>[0]["data"]) =>
  (await db.dataRequest.updateMany({ where: { id: request.id, updatedAt: request.updatedAt, outcome: null }, data })).count === 1;

/** من أرسل من حسابه يصله بريد. إن تعذر يبقى ذلك ظاهرًا على الطلب */
async function tellCandidate(request: { id: string; channel: string }, event: "data_request.extended" | "data_request.closed") {
  if (request.channel !== "ACCOUNT") return;
  const sent = await notifyDataRequestCandidate(request.id, event).catch((error) => {
    console.error("[data-requests] mail failed", request.id, error);
    return false;
  });
  await db.dataRequest.updateMany({ where: { id: request.id }, data: { mailFailedAt: sent ? null : new Date() } });
}

export async function assignRequestAction(_prev: RequestState, formData: FormData): Promise<RequestState> {
  const admin = await requireAdmin(formData);
  const request = await seenRequest(formData);
  if (!request) return changed();
  const assigneeId = String(formData.get("assigneeId") ?? "") || null;
  if (assigneeId && !(await db.user.count({ where: { id: assigneeId, role: "ADMIN", isActive: true } }))) return { error: "assignee" };
  // ما وصل من تذكير وصل غيره
  if (!(await save(request, { assigneeId, ...(assigneeId !== request.assigneeId ? { warnedAt: null, overdueSentAt: null } : {}) }))) return changed();
  await log(admin.id, "assigned", request.id, assigneeId ? { assigneeId } : {});
  refresh();
  return { ok: true };
}

export async function verifyRequestAction(_prev: RequestState, formData: FormData): Promise<RequestState> {
  const admin = await requireAdmin(formData);
  const request = await seenRequest(formData);
  if (!request || request.verifiedAt) return changed();
  if (!(await save(request, { verifiedAt: new Date() }))) return changed();
  await log(admin.id, "verified", request.id);
  refresh();
  return { ok: true };
}

export async function extendRequestAction(_prev: RequestState, formData: FormData): Promise<RequestState> {
  const admin = await requireAdmin(formData);
  const parsed = extendRequestSchema(MAX_EXTENSION_DAYS).safeParse(fields(formData));
  if (!parsed.success) return { error: "invalid" };
  const request = await seenRequest(formData);
  if (!request) return changed();
  const now = new Date();
  if (!canExtend(request, now)) return { error: "late" };
  const dueAt = endOfDayAfter(zonedDay(request.dueAt), parsed.data.days);
  if (!(await save(request, { dueAt, extendedAt: now, extensionReason: parsed.data.reason, warnedAt: null }))) return changed();
  await log(admin.id, "extended", request.id, { due: zonedDay(dueAt) });
  await tellCandidate(request, "data_request.extended");
  refresh();
  return { ok: true };
}

export async function closeRequestAction(_prev: RequestState, formData: FormData): Promise<RequestState> {
  const admin = await requireAdmin(formData);
  const parsed = closeRequestSchema.safeParse(fields(formData));
  if (!parsed.success) return { error: "invalid" };
  const request = await seenRequest(formData);
  if (!request) return changed();
  const { outcome, reply } = parsed.data;
  if (!canClose(request, outcome)) return { error: "unverified" };
  if (!(await save(request, { outcome, reply, closedAt: new Date() }))) return changed();
  await log(admin.id, "closed", request.id, { outcome });
  await tellCandidate(request, "data_request.closed");
  refresh();
  return { ok: true };
}

/** محو نص طلب مغلق وبيانات صاحبه، لمن طلب الحذف من خارج حسابه. النوع والتواريخ والنتيجة تبقى */
export async function eraseRequestAction(formData: FormData) {
  const admin = await requireAdmin(formData);
  const id = String(formData.get("requestId") ?? "");
  const { count } = await db.dataRequest.updateMany({ where: { id, outcome: { not: null }, clearedAt: null, channel: { not: "ACCOUNT" } }, data: cleared(new Date()) });
  if (count) await log(admin.id, "erased", id);
  refresh();
}
