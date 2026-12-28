/** أحداث الإشعارات الفورية. تكتبها مشغّلات قاعدة البيانات (migration webhooks) بهذه الأسماء */
export const WEBHOOK_EVENTS = ["job.published", "job.closed", "application.created", "application.updated", "application.hired", "application.deleted"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
/** إشعار تجربة يرسله المدير من الشاشة، ولا يُشترك فيه */
export const PING = "ping";

export const eventKey = (event: string) => event.replace(".", "_") as "job_published";

/** أين تُقرأ التفاصيل في واجهة الربط، بصلاحية المفتاح ونطاقه. المحذوف لا تفاصيل له */
const PATHS: Record<WebhookEvent, string | null> = {
  "job.published": "jobs",
  "job.closed": "jobs",
  "application.created": "applications",
  "application.updated": "applications",
  "application.hired": "hires",
  "application.deleted": null,
};

/** نص الإشعار: معرّفات ووقت فقط، بلا أي بيانات شخصية. لا يتغير بين المحاولات */
export function webhookBody(d: { type: string; recordId: string; createdAt: Date }): string {
  const resource = Object.hasOwn(PATHS, d.type) ? PATHS[d.type as WebhookEvent] : null;
  return JSON.stringify({ type: d.type, timestamp: d.createdAt.toISOString(), data: { id: d.recordId, path: resource && `/api/v1/${resource}/${d.recordId}` } });
}

/** بعد كل محاولة فاشلة: دقيقة، ثم 5 و30 دقيقة، ثم ساعتان و6 و15 ساعة. المجموع نحو يوم */
const RETRY_MINUTES = [1, 5, 30, 120, 360, 900];
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
export function nextAttempt(attempts: number, now: Date): Date | null {
  const minutes = RETRY_MINUTES[attempts - 1];
  return minutes === undefined ? null : new Date(now.getTime() + minutes * 60_000);
}
