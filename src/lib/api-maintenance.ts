import "server-only";
import { ACCESS_LOG_DAYS, DELETION_DAYS } from "@/lib/api";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/notify";
import { enqueueEmails } from "@/lib/queue";
import { WEBHOOK_LOG_DAYS, reportStopped } from "@/lib/webhooks";

const DAY = 24 * 3600 * 1000;
export const WARN_DAYS = 14;

/** يومي: حذف سجل الوصول وإشعارات الحذف القديمة، وتنبيه مدراء النظام قبل انتهاء مفتاح مستخدم */
export async function maintainApi(now = new Date()) {
  const before = (days: number) => ({ lt: new Date(now.getTime() - days * DAY) });
  await db.apiAccess.deleteMany({ where: { createdAt: before(ACCESS_LOG_DAYS) } });
  await db.deletedApplication.deleteMany({ where: { deletedAt: before(DELETION_DAYS) } });

  // سجل الإشعارات الفورية، والأسرار التي انتهى تداخلها
  await db.webhookDelivery.deleteMany({ where: { createdAt: before(WEBHOOK_LOG_DAYS) } });
  await db.webhookEndpoint.updateMany({ where: { oldSecretUntil: { lt: now } }, data: { oldSecret: null, oldSecretUntil: null } });
  await reportStopped();

  const expiring = await db.apiKey.findMany({
    where: { revokedAt: null, warnedAt: null, lastUsedAt: { not: null }, expiresAt: { gt: now, lte: new Date(now.getTime() + WARN_DAYS * DAY) } },
    select: { id: true, name: true, expiresAt: true },
  });
  if (!expiring.length) return;
  const admins = await db.user.findMany({ where: { role: "ADMIN", isActive: true }, select: { id: true, locale: true } });
  for (const key of expiring) {
    const claimed = await db.apiKey.updateMany({ where: { id: key.id, warnedAt: null }, data: { warnedAt: now } });
    if (claimed.count !== 1) continue;
    const date = key.expiresAt.toLocaleDateString("en-GB", { timeZone: process.env.APP_TIMEZONE || "Asia/Riyadh", dateStyle: "medium" });
    const queued = await enqueueEmails(admins.map((a) => ({ event: "api.key_expiring", userId: a.id, vars: { key: key.name, date, link: `${appUrl()}/${a.locale}/dashboard/integrations` } })));
    // يُعاد التنبيه غدًا
    if (!queued) await db.apiKey.updateMany({ where: { id: key.id }, data: { warnedAt: null } });
  }
}
