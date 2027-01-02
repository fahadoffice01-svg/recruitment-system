import { MAIL_REASONS, type MailReason } from "@/lib/mail-errors";

export const MARKS = ["worker", "mail_ok", "mail_error", "maintenance_ok", "maintenance_error", "backup"] as const;
export type Mark = (typeof MARKS)[number];
export type Marks = Partial<Record<Mark, { at: Date; detail: string | null }>>;

/** ok يعمل، bad يحتاج إجراءً، unknown لم يُسجل شيء بعد */
export type State = "ok" | "bad" | "unknown";
export type Check = { state: State; at: Date | null; reason?: MailReason };

const MINUTE = 60_000;
/** المهام التلقائية تعمل كل دقيقة */
export const WORKER_LATE_MS = 5 * MINUTE;
/** النسخ الاحتياطي والصيانة كل يوم، وساعتان لما يطول منهما */
export const DAILY_LATE_MS = 26 * 60 * MINUTE;

/** آخر نجاح وآخر تعثر: الأحدث منهما هو الحال */
function latest(ok: Marks[Mark], error: Marks[Mark]): Check {
  if (error && (!ok || error.at > ok.at)) {
    const reason = MAIL_REASONS.find((r) => r === error.detail);
    return { state: "bad", at: error.at, ...(reason ? { reason } : {}) };
  }
  return { state: ok ? "ok" : "unknown", at: ok?.at ?? null };
}

const fresh = (mark: Marks[Mark], lateMs: number, now: Date): State => (!mark ? "unknown" : now.getTime() - mark.at.getTime() <= lateMs ? "ok" : "bad");

export function systemChecks(marks: Marks, now = new Date()) {
  const worker: Check = { state: fresh(marks.worker, WORKER_LATE_MS, now), at: marks.worker?.at ?? null };
  const maintenance = latest(marks.maintenance_ok, marks.maintenance_error);
  // توقفت الصيانة دون أن تسجل تعثرًا
  if (maintenance.state === "ok" && fresh(marks.maintenance_ok, DAILY_LATE_MS, now) === "bad") maintenance.state = "bad";
  return {
    worker,
    mail: latest(marks.mail_ok, marks.mail_error),
    maintenance,
    backup: { state: fresh(marks.backup, DAILY_LATE_MS, now), at: marks.backup?.at ?? null } satisfies Check,
  };
}
