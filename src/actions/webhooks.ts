"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { logActivity } from "@/lib/activity";
import { requireRole } from "@/lib/dal";
import { db } from "@/lib/db";
import { allowHit } from "@/lib/rate-limit";
import { webhookSchema } from "@/lib/validation";
import { PING } from "@/lib/webhook-events";
import { newWebhookSecret } from "@/lib/webhook-security";
import { SECRET_OVERLAP_MS, pingWebhook, resolvesInside, sealWebhookSecret, webhookTarget } from "@/lib/webhooks";
import { routing } from "@/i18n/routing";

export type WebhookState = { error?: "invalid" | "url" | "blocked" | "companyGone" | "gone" | "tooMany"; ok?: boolean; secret?: string; ping?: { status: number | null; error: string | null } } | undefined;

function requireAdmin(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return requireRole(hasLocale(routing.locales, value) ? value : routing.defaultLocale, ["ADMIN"]);
}

const refresh = () => revalidatePath("/[locale]/dashboard/integrations/webhooks", "page");
const restartPending = (tx: Pick<typeof db, "webhookDelivery">, endpointId: string) => tx.webhookDelivery.updateMany({ where: { endpointId, status: "PENDING", type: { not: PING } }, data: { attempts: 0, nextAttemptAt: new Date() } });
const idFrom = (formData: FormData) => String(formData.get("endpointId") ?? "");

/** إضافة عنوان أو تعديله. السر يعود مرة واحدة عند الإضافة */
export async function saveWebhookAction(_prev: WebhookState, formData: FormData): Promise<WebhookState> {
  const admin = await requireAdmin(formData);
  const parsed = webhookSchema.safeParse({ name: formData.get("name"), url: formData.get("url"), events: formData.getAll("events").map(String), companyId: formData.get("companyId") ?? undefined });
  if (!parsed.success) return { error: "invalid" };
  const { name, url, events } = parsed.data;
  const companyId = parsed.data.companyId || null;
  const target = webhookTarget(url);
  if (target === "blocked" || (typeof target === "object" && !target.internal && (await resolvesInside(target.url)))) return { error: "blocked" };
  if (target === "invalid") return { error: "url" };

  const id = idFrom(formData);
  const current = id ? await db.webhookEndpoint.findUnique({ where: { id }, select: { companyId: true, url: true } }) : null;
  if (id && !current) return { error: "gone" };
  // شركة أُرشفت بعد فتح الصفحة. ومن اشترك فيها سابقًا يبقى تعديله ممكنًا
  if (companyId && companyId !== current?.companyId && !(await db.company.count({ where: { id: companyId, archivedAt: null } }))) return { error: "companyGone" };

  const data = { name, url: target.url.href, events, companyId };
  // الرابط قد يحمل رمزًا سريًا، فلا يدخل السجل إلا أصله
  const metadata = { name, origin: target.url.origin, events, companyId };
  if (id) {
    const { count } = await db.webhookEndpoint.updateMany({ where: { id }, data });
    if (!count) return { error: "gone" };
    // رابط مُصحح: يُرسل ما ينتظر الآن، لا بعد مهلة الرابط السابق
    if (current!.url !== data.url) await restartPending(db, id);
    await logActivity({ actorId: admin.id, action: "webhook.updated", entityType: "WebhookEndpoint", entityId: id, metadata });
    refresh();
    return { ok: true };
  }
  const secret = newWebhookSecret();
  const created = await db.webhookEndpoint.create({ data: { ...data, secret: sealWebhookSecret(secret), createdById: admin.id }, select: { id: true } });
  await logActivity({ actorId: admin.id, action: "webhook.created", entityType: "WebhookEndpoint", entityId: created.id, metadata });
  refresh();
  return { ok: true, secret };
}

/** سر جديد. السابق يوقّع معه يومًا ليُبدَّل دون انقطاع، ثم يُحذف */
export async function rotateWebhookSecretAction(_prev: WebhookState, formData: FormData): Promise<WebhookState> {
  const admin = await requireAdmin(formData);
  const id = idFrom(formData);
  const endpoint = await db.webhookEndpoint.findUnique({ where: { id }, select: { secret: true } });
  if (!endpoint) return { error: "gone" };
  const secret = newWebhookSecret();
  const { count } = await db.webhookEndpoint.updateMany({
    where: { id, secret: endpoint.secret },
    data: { secret: sealWebhookSecret(secret), oldSecret: endpoint.secret, oldSecretUntil: new Date(Date.now() + SECRET_OVERLAP_MS) },
  });
  if (!count) return { error: "gone" };
  await logActivity({ actorId: admin.id, action: "webhook.secret_rotated", entityType: "WebhookEndpoint", entityId: id });
  refresh();
  return { ok: true, secret };
}

export async function pingWebhookAction(_prev: WebhookState, formData: FormData): Promise<WebhookState> {
  const admin = await requireAdmin(formData);
  const id = idFrom(formData);
  if (!(await db.webhookEndpoint.count({ where: { id } }))) return { error: "gone" };
  if (!allowHit(`webhook-ping:${admin.id}`, 20, 60_000)) return { error: "tooMany" };
  const outcome = await pingWebhook(id);
  refresh();
  return { ping: { status: outcome?.httpStatus ?? null, error: outcome ? outcome.error : "connection" } };
}

/** إيقاف أو تشغيل. عند التشغيل يُعاد ما بقي منتظرًا من البداية، فلا توقفه محاولة أخيرة قديمة */
export async function toggleWebhookAction(formData: FormData) {
  const admin = await requireAdmin(formData);
  const id = idFrom(formData);
  const active = formData.get("active") === "true";
  const changed = await db.$transaction(async (tx) => {
    const { count } = await tx.webhookEndpoint.updateMany({ where: { id, active: !active }, data: { active, failedAt: null } });
    if (count && active) await restartPending(tx, id);
    return count;
  });
  if (changed) await logActivity({ actorId: admin.id, action: active ? "webhook.enabled" : "webhook.disabled", entityType: "WebhookEndpoint", entityId: id });
  refresh();
}

/** إعادة إشعار فشل، أو كل ما فشل لهذا العنوان */
export async function retryWebhookAction(formData: FormData) {
  const admin = await requireAdmin(formData);
  const id = idFrom(formData);
  const deliveryId = String(formData.get("deliveryId") ?? "");
  const { count } = await db.webhookDelivery.updateMany({
    where: { endpointId: id, endpoint: { active: true }, status: "FAILED", type: { not: PING }, ...(deliveryId ? { id: deliveryId } : {}) },
    data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date() },
  });
  if (count) await logActivity({ actorId: admin.id, action: "webhook.retried", entityType: "WebhookEndpoint", entityId: id, metadata: { count } });
  refresh();
}

export async function deleteWebhookAction(formData: FormData) {
  const admin = await requireAdmin(formData);
  const id = idFrom(formData);
  const { count } = await db.webhookEndpoint.deleteMany({ where: { id } });
  if (count) await logActivity({ actorId: admin.id, action: "webhook.deleted", entityType: "WebhookEndpoint", entityId: id });
  refresh();
}
