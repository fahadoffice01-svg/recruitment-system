import "server-only";
import { db } from "@/lib/db";
import { mailReason, type MailReason } from "@/lib/mail-errors";
import { enqueueEmails, type EmailJob } from "@/lib/queue";
import { systemChecks, type Mark, type Marks } from "@/lib/system-rules";
import type { Prisma } from "@/generated/prisma/client";

const DAY = 86_400_000;
export const FAILURE_DAYS = 14;

/** تسجيل العلامة لا يوقف العمل الذي يسجلها */
export async function mark(key: Mark, detail: string | null = null, at = new Date()) {
  await db.systemMark.upsert({ where: { key }, create: { key, at, detail }, update: { at, detail } }).catch((error) => console.error("[system]", key, error));
}

const shared = globalThis as unknown as { lastMail?: { key: string; at: number } };

/** حال خادم البريد بعد كل إرسال. الحال نفسه يُكتب مرة في الدقيقة، فدفعة كبيرة لا تكتب مع كل رسالة */
export async function markMail(reason: MailReason | null) {
  const key = reason ?? "ok";
  const now = Date.now();
  if (shared.lastMail?.key === key && now - shared.lastMail.at < 60_000) return;
  shared.lastMail = { key, at: now };
  await mark(reason ? "mail_error" : "mail_ok", reason);
}

export async function loadChecks(now = new Date()) {
  const rows = await db.systemMark.findMany();
  return systemChecks(Object.fromEntries(rows.map((r) => [r.key, r])) as Marks, now);
}

/** ما يُعرض لمدير النظام في صفحته الأولى: هل يحتاج النظام إليه؟ */
export async function systemNeedsAttention() {
  const [checks, undelivered] = await Promise.all([loadChecks(), db.emailFailure.count()]);
  return { undelivered, attention: undelivered > 0 || Object.values(checks).some((c) => c.state === "bad") };
}

/** رسالة تُركت بعد كل المحاولات. رابط كلمة المرور لا يُعاد: يطلبه صاحبه من جديد */
export async function recordUndelivered(job: EmailJob, queuedAt: Date, error: unknown) {
  if (job.event === "auth.password_reset") return;
  try {
    await db.emailFailure.create({ data: { userId: job.userId, event: job.event, data: job as unknown as Prisma.InputJsonObject, reason: mailReason(error), queuedAt } });
  } catch (e) {
    // حُذف الحساب أثناء المحاولة
    if ((e as { code?: string }).code !== "P2003") throw e;
  }
}

export const undelivered = (take: number) =>
  db.emailFailure.findMany({ orderBy: { failedAt: "desc" }, take, select: { id: true, event: true, reason: true, failedAt: true, user: { select: { name: true, email: true } } } });

/** تعود إلى الطابور، وما انتهى وقته منها يُترك عند الإرسال. تعيد null إن تعذر ذلك، وتبقى الرسائل في القائمة */
export async function resendUndelivered(where: Prisma.EmailFailureWhereInput) {
  if (process.env.EMAIL_DISABLED === "true") return null;
  return db
    .$transaction(
      async (tx) => {
        // ضغطتان معًا تتتابعان، فلا تُرسل رسالة مرتين
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('undelivered'))`;
        const rows = await tx.emailFailure.findMany({ where, orderBy: { failedAt: "asc" }, take: 1000 });
        if (!rows.length) return 0;
        await tx.emailFailure.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
        const queued = await enqueueEmails(rows.map((r) => ({ ...(r.data as unknown as EmailJob), resentFrom: r.queuedAt.toISOString() })));
        if (!queued) throw new Error("queue unavailable");
        return rows.length;
      },
      { timeout: 30_000 },
    )
    .catch((error) => {
      console.error("[system] resend", error);
      return null;
    });
}

export async function purgeUndelivered(now = new Date()) {
  await db.emailFailure.deleteMany({ where: { failedAt: { lt: new Date(now.getTime() - FAILURE_DAYS * DAY) } } });
}
