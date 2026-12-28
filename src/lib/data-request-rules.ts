import { APP_TIMEZONE, endOfZonedDay, utcToZonedLocal } from "@/lib/zoned-time";

// مهلة اللائحة التنفيذية لنظام حماية البيانات الشخصية (المادة 3): 30 يومًا، وتمديد واحد لا يتجاوز 30 يومًا بسبب يُبلَّغ به صاحب الطلب مسبقًا
export const RESPONSE_DAYS = 30;
export const MAX_EXTENSION_DAYS = 30;
/** تذكير المسؤول قبل الموعد بهذه الأيام */
export const WARN_DAYS = 7;
/** طلبات مفتوحة للمتقدم الواحد في وقت واحد */
export const MAX_OPEN = 3;

const DAY = 24 * 3600 * 1000;

export const zonedDay = (date: Date, timeZone = APP_TIMEZONE) => utcToZonedLocal(date, timeZone).slice(0, 10);

/** آخر لحظة في اليوم رقم days بعد هذا اليوم، بتوقيت الشركة. أيام تقويمية لا أيام عمل */
export function endOfDayAfter(day: string, days: number, timeZone = APP_TIMEZONE): Date {
  const later = new Date(new Date(`${day}T00:00:00Z`).getTime() + days * DAY).toISOString().slice(0, 10);
  return endOfZonedDay(later, timeZone)!;
}

/** المهلة من يوم وصول الطلب إلى الشركة، لا من يوم تسجيله */
export const dueDate = (receivedDay: string, timeZone = APP_TIMEZONE) => endOfDayAfter(receivedDay, RESPONSE_DAYS, timeZone);

/** يوم وصول طلب من خارج النظام: ليس في المستقبل، ولا أقدم من سنة حتى لا يُحفظ خطأ كتابة */
export function isReceivedDay(day: string, now: Date, timeZone = APP_TIMEZONE): boolean {
  const today = zonedDay(now, timeZone);
  const oldest = new Date(new Date(`${today}T00:00:00Z`).getTime() - 366 * DAY).toISOString().slice(0, 10);
  return !!endOfZonedDay(day, timeZone) && day <= today && day >= oldest;
}

type State = { outcome: string | null; dueAt: Date; extendedAt: Date | null; verifiedAt: Date | null };

export const isOverdue = (r: Pick<State, "outcome" | "dueAt">, now: Date) => !r.outcome && r.dueAt < now;
/** مرة واحدة، وقبل انتهاء المهلة الأولى */
export const canExtend = (r: State, now: Date) => !r.outcome && !r.extendedAt && r.dueAt >= now;
/** لا يُنفذ طلب قبل التحقق من هوية صاحبه، ويمكن رفضه لتعذر التحقق */
export const canClose = (r: State, outcome: string) => !r.outcome && (outcome === "REFUSED" || !!r.verifiedAt);
