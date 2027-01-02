import "server-only";
import { PgBoss } from "pg-boss";
import { emailPriority, type EmailEvent } from "@/lib/email-templates";

export const EMAIL_QUEUE = "email";
export const REMINDER_QUEUE = "interview-reminders";
export const RETENTION_QUEUE = "data-retention";
export const AUTOMATION_QUEUE = "automation";

export type EmailJob = {
  event: EmailEvent;
  userId: string;
  vars: Record<string, string>;
  /** شركة الوظيفة التي تخصها الرسالة، ويظهر اسمها فيها */
  companyId?: string;
  /** يُرفق ملف تقويم المقابلة مع الرسالة */
  interviewId?: string;
  /** لمقيّم أُزيل من المقابلة: ملف تقويم يحذف الموعد من تقويمه */
  removed?: { start: string; durationMinutes: number };
  /** رسالة إلى المتقدم: يُقرأ نصها عند الإرسال، فلا يبقى في الطابور بعد حذف حسابه */
  messageId?: string;
  /** رسالة من بنك المواهب: لا تُرسل إن انتهت الموافقة قبل وصول دورها */
  pool?: { consentId?: string; companyId?: string };
  /** دعوة أو عرض تخصهما الرسالة: إن تأخرت فوق انتهائهما لا تُرسل */
  inviteId?: string;
  /** موعد المقابلة كما كُتب في الرسالة */
  startsAt?: string;
  offerFor?: string;
  /** مهلة العرض كما كُتبت في الرسالة */
  offerUntil?: string;
  /** أعاد مدير النظام إرسالها: متى أُضيفت أول مرة */
  resentFrom?: string;
};

const globalForBoss = globalThis as unknown as { boss?: Promise<PgBoss> };

function connectionString() {
  // نحذف ?schema=public الخاص بـ Prisma؛ pg-boss يستخدم مخططه الخاص
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.searchParams.delete("schema");
  return url.toString();
}

/** نسخة واحدة من pg-boss لكل عملية، تُنشئ جداولها في مخطط pgboss تلقائيًا */
export function getBoss(): Promise<PgBoss> {
  globalForBoss.boss ??= (async () => {
    const boss = new PgBoss({ connectionString: connectionString(), schema: "pgboss" });
    boss.on("error", (error) => console.error("[queue]", error));
    await boss.start();
    for (const name of [EMAIL_QUEUE, REMINDER_QUEUE, RETENTION_QUEUE, AUTOMATION_QUEUE]) {
      await boss.createQueue(name);
    }
    return boss;
  })().catch((error) => {
    globalForBoss.boss = undefined;
    throw error;
  });
  return globalForBoss.boss;
}

/**
 * إضافة رسائل إلى طابور البريد. فشل الطابور لا يُفشل العملية الأصلية
 * (مثل التقديم أو الجدولة)، ويُسجل الخطأ فقط ويعود false.
 */
export async function enqueueEmails(jobs: EmailJob[], options: { delaySeconds?: number } = {}): Promise<boolean> {
  if (jobs.length === 0 || process.env.EMAIL_DISABLED === "true") return true;
  try {
    const boss = await getBoss();
    await boss.insert(
      EMAIL_QUEUE,
      jobs.map((data) => ({
        data,
        // نحو سبع ساعات: تعطل خادم البريد في الليل لا يُسقط الرسائل
        retryLimit: 12,
        retryDelay: 60,
        retryBackoff: true,
        retryDelayMax: 3600,
        priority: emailPriority(data.event),
        ...(options.delaySeconds ? { startAfter: new Date(Date.now() + options.delaySeconds * 1000) } : {}),
      })),
    );
    return true;
  } catch (error) {
    console.error("[queue] enqueue failed", error);
    return false;
  }
}

/** رسائل تعثر إرسالها وستُعاد تلقائيًا */
export async function emailsWaiting(): Promise<number> {
  const boss = await getBoss();
  const { rows } = await boss.getDb().executeSql("SELECT count(*)::int AS n FROM pgboss.job WHERE name = $1 AND state = 'retry'", [EMAIL_QUEUE]);
  return rows[0]?.n ?? 0;
}
