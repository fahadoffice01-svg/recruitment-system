import "server-only";
import { randomUUID } from "node:crypto";
import { lookup as resolve } from "node:dns";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import type { WebhookDelivery, WebhookEndpoint } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/notify";
import { enqueueEmails } from "@/lib/queue";
import { PING, nextAttempt, webhookBody } from "@/lib/webhook-events";
import { internalOrigins, isPublicAddress, openSecret, parseTarget, sealSecret, signWebhook } from "@/lib/webhook-security";

const TIMEOUT_MS = 10_000;
/** إن توقف الخادم أثناء الإرسال تُعاد المحاولة بعد هذه المهلة */
const LEASE_MS = 2 * 60_000;
const BATCH = 5;
export const SECRET_OVERLAP_MS = 24 * 3600 * 1000;
export const WEBHOOK_LOG_DAYS = 30;

export const webhookTarget = (url: string) => parseTarget(url, internalOrigins(process.env.WEBHOOK_INTERNAL_ORIGINS));
export const sealWebhookSecret = (secret: string) => sealSecret(secret, process.env.AUTH_SECRET ?? "");

class Blocked extends Error {}

/** يُفحص العنوان الذي سيُتصل به فعلًا، فلا يفيد تغيير DNS بين الفحص والاتصال */
const publicOnly: LookupFunction = (hostname, options, callback) =>
  resolve(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return callback(new Blocked("address is not public"), "", 0);
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });

/** عند الحفظ: اسم يشير الآن إلى عنوان داخلي يُرفض مبكرًا. واسم لا يُحل بعد يُفحص عند الإرسال */
export function resolvesInside(url: URL): Promise<boolean> {
  return new Promise((done) => publicOnly(url.hostname.replace(/^\[|\]$/g, ""), { all: true }, (error) => done(error instanceof Blocked)));
}

type Outcome = { httpStatus: number | null; error: string | null };

function errorCode(error: unknown): string {
  const { name, code = "" } = error as { name?: string; code?: string };
  if (error instanceof Blocked) return "blocked";
  if (name === "AbortError" || name === "TimeoutError") return "timeout";
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return "dns";
  return /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/.test(code) ? "tls" : "connection";
}

/** طلب واحد: لا يتبع التحويل، ولا يقرأ نص الرد، ولا يعيد استخدام اتصال سابق */
function post(target: { url: URL; internal: boolean }, headers: Record<string, string>, body: string): Promise<Outcome> {
  return new Promise((done) => {
    const fail = (error: unknown) => done({ httpStatus: null, error: errorCode(error) });
    try {
      const request = (target.url.protocol === "https:" ? https : http).request(target.url, {
        method: "POST",
        agent: false,
        headers: { ...headers, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), "User-Agent": "ATS-Webhooks/1" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(target.internal ? {} : { lookup: publicOnly }),
      });
      request.on("error", fail);
      // رد 101 أو قطع الاتصال قد ينهيان الطلب بلا رد ولا خطأ. بعد أي نتيجة سابقة لا أثر لهذا
      request.on("close", () => fail(new Error("closed")));
      request.on("response", (response) => {
        const status = response.statusCode ?? 0;
        response.destroy();
        done({ httpStatus: status, error: status >= 200 && status < 300 ? null : "status" });
      });
      request.end(body);
    } catch (error) {
      fail(error);
    }
  });
}

async function send(endpoint: WebhookEndpoint, delivery: WebhookDelivery, now: Date): Promise<Outcome> {
  const target = webhookTarget(endpoint.url);
  if (typeof target === "string") return { httpStatus: null, error: "blocked" };
  const open = (sealed: string) => openSecret(sealed, process.env.AUTH_SECRET ?? "");
  const secret = open(endpoint.secret);
  if (!secret) return { httpStatus: null, error: "secret" };
  const old = endpoint.oldSecret && endpoint.oldSecretUntil && endpoint.oldSecretUntil > now ? open(endpoint.oldSecret) : null;
  const body = webhookBody(delivery);
  const timestamp = Math.floor(now.getTime() / 1000);
  const signature = [secret, old].filter((s) => s !== null).map((s) => signWebhook(s, delivery.id, timestamp, body)).join(" ");
  return post(target, { "webhook-id": delivery.id, "webhook-timestamp": String(timestamp), "webhook-signature": signature }, body);
}

/** محاولة واحدة. الحجز أولًا، فلا يرسلها خادمان معًا */
async function attempt(delivery: WebhookDelivery & { endpoint: WebhookEndpoint }): Promise<Outcome | null> {
  const now = new Date();
  const claimed = await db.webhookDelivery.updateMany({
    where: { id: delivery.id, status: "PENDING", attempts: delivery.attempts, nextAttemptAt: delivery.nextAttemptAt },
    data: { attempts: { increment: 1 }, attemptedAt: now, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
  });
  if (claimed.count !== 1) return null;
  const outcome = await send(delivery.endpoint, delivery, now);
  const done = new Date();
  const mine = { id: delivery.id, attempts: delivery.attempts + 1, status: "PENDING" as const };
  if (!outcome.error) {
    await db.webhookDelivery.updateMany({ where: mine, data: { ...outcome, status: "DELIVERED" } });
    // التجربة لا تُحسب: نظام يقبلها ويرفض الأحداث يبقى متعثرًا
    if (delivery.type !== PING) await db.webhookEndpoint.updateMany({ where: { id: delivery.endpointId }, data: { lastSuccessAt: done } });
    return outcome;
  }
  const retry = delivery.type === PING ? null : nextAttempt(delivery.attempts + 1, done);
  const saved = await db.webhookDelivery.updateMany({ where: mine, data: { ...outcome, ...(retry ? { nextAttemptAt: retry } : { status: "FAILED" }) } });
  if (saved.count === 1 && !retry && delivery.type !== PING) await stopFailing(delivery.endpointId, delivery.createdAt, done);
  return outcome;
}

/** يوم من المحاولات بلا أي نجاح منذ الحدث: نوقف العنوان مرة ونبلغ مدراء النظام. ورفض إشعار واحد وسط نجاح غيره لا يوقفه */
async function stopFailing(id: string, since: Date, now: Date) {
  const { count } = await db.webhookEndpoint.updateMany({
    where: { id, active: true, OR: [{ lastSuccessAt: null }, { lastSuccessAt: { lt: since } }] },
    data: { active: false, failedAt: now, notifiedAt: null },
  });
  if (count) await reportStopped();
}

/** يبلغ مدراء النظام بكل عنوان أُوقف تلقائيًا مرة واحدة. ويُستدعى يوميًا أيضًا لما تعذر إبلاغه */
export async function reportStopped() {
  const where = { active: false, failedAt: { not: null }, notifiedAt: null };
  const stopped = await db.webhookEndpoint.findMany({ where, select: { id: true, name: true } });
  if (!stopped.length) return;
  const admins = await db.user.findMany({ where: { role: "ADMIN", isActive: true }, select: { id: true, locale: true } });
  for (const { id, name } of stopped) {
    const claimed = await db.webhookEndpoint.updateMany({ where: { id, ...where }, data: { notifiedAt: new Date() } });
    if (!claimed.count) continue;
    const queued = await enqueueEmails(admins.map((a) => ({ event: "webhook.disabled", userId: a.id, vars: { name, link: `${appUrl()}/${a.locale}/dashboard/integrations/webhooks` } })));
    if (!queued) await db.webhookEndpoint.updateMany({ where: { id }, data: { notifiedAt: null } });
  }
}

const busy = new Set<string>();

async function drain(endpointId: string) {
  if (busy.has(endpointId)) return;
  busy.add(endpointId);
  try {
    for (;;) {
      const due = await db.webhookDelivery.findMany({
        where: { endpointId, status: "PENDING", nextAttemptAt: { lte: new Date() }, endpoint: { active: true } },
        orderBy: { nextAttemptAt: "asc" },
        take: BATCH,
        include: { endpoint: true },
      });
      const outcomes = await Promise.all(due.map(attempt));
      if (due.length < BATCH || outcomes.every((o) => o?.error)) return;
    }
  } finally {
    busy.delete(endpointId);
  }
}

/** يرسل ما حان وقته. كل عنوان وحده، فنظام بطيء لا يؤخر غيره */
export async function sendDueWebhooks() {
  const endpoints = await db.webhookEndpoint.findMany({ where: { active: true, deliveries: { some: { status: "PENDING", nextAttemptAt: { lte: new Date() } } } }, select: { id: true } });
  await Promise.all(endpoints.map((e) => drain(e.id).catch((error) => console.error("[webhooks]", e.id, error))));
}

/** إشعار تجربة فوري، ولو كان العنوان متوقفًا، ليُجرَّب الإصلاح قبل التشغيل */
export async function pingWebhook(endpointId: string): Promise<Outcome | null> {
  const now = new Date();
  // موعده بعد المهلة، فلا يسبقنا إليه المرسل الدوري
  const delivery = await db.webhookDelivery.create({
    data: { id: `msg_${randomUUID().replaceAll("-", "")}`, endpointId, type: PING, recordId: endpointId, createdAt: now, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
    include: { endpoint: true },
  });
  return attempt(delivery);
}

const EVERY_MS = 3_000;

export function startWebhooks() {
  setInterval(() => {
    sendDueWebhooks().catch((error) => console.error("[webhooks]", error));
  }, EVERY_MS).unref();
}
