import "server-only";

/**
 * تحديد عدد محاولات الدخول الفاشلة لكل بريد.
 * التخزين في الذاكرة يكفي لخادم واحد؛ عند تشغيل أكثر من نسخة ننقله إلى قاعدة البيانات.
 */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;

const failures = new Map<string, { count: number; resetAt: number }>();

export function isLocked(key: string, now = Date.now()): boolean {
  const entry = failures.get(key);
  if (!entry) return false;
  if (entry.resetAt <= now) {
    failures.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

export function recordFailure(key: string, now = Date.now()): void {
  const entry = failures.get(key);
  if (!entry || entry.resetAt <= now) {
    failures.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearFailures(key: string): void {
  failures.delete(key);
}

const hits = new Map<string, { count: number; resetAt: number }>();

/**
 * حد عام لعدد العمليات في نافذة زمنية (مثل إنشاء الحسابات من عنوان IP واحد).
 * يعيد false إذا تجاوز المفتاح الحد.
 */
export function allowHit(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  const entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= max;
}
