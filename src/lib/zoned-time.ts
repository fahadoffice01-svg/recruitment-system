import { MAX_WALK_DAYS } from "@/lib/holidays";

export const APP_TIMEZONE = process.env.APP_TIMEZONE || "Asia/Riyadh";

/**
 * تحويل وقت محلي بتوقيت الشركة (من حقل datetime-local) إلى لحظة UTC.
 * يعمل مع أي منطقة زمنية دون مكتبات إضافية.
 */
export function zonedLocalToUtc(local: string, timeZone = APP_TIMEZONE): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const offset = tzOffsetMs(new Date(asUtc), timeZone);
  const result = new Date(asUtc - offset);
  // تصحيح عند تغيّر التوقيت الصيفي بين التقديرين
  const offset2 = tzOffsetMs(result, timeZone);
  return offset2 === offset ? result : new Date(asUtc - offset2);
}

/** آخر ثانية من اليوم بتوقيت الشركة */
export function endOfZonedDay(day: string, timeZone = APP_TIMEZONE): Date | null {
  const lastMinute = zonedLocalToUtc(`${day}T23:59`, timeZone);
  return lastMinute && new Date(lastMinute.getTime() + 59_000);
}

/** اليوم بتوقيت الشركة (YYYY-MM-DD) */
export const zonedDay = (date: Date, timeZone = APP_TIMEZONE) => utcToZonedLocal(date, timeZone).slice(0, 10);

/** آخر يوم العمل رقم days بعد اليوم. weekdays: أيام عمل الشركة (0 الأحد)، وإن خلت فكل الأيام أيام عمل. closed: الإجازات */
export function endOfWorkingDay(from: Date, days: number, weekdays: number[], timeZone = APP_TIMEZONE, closed: (day: string) => boolean = () => false): Date {
  const day = new Date(`${zonedDay(from, timeZone)}T00:00:00Z`);
  for (let left = days, walked = 0; left > 0 && walked < MAX_WALK_DAYS; walked++) {
    day.setUTCDate(day.getUTCDate() + 1);
    if ((!weekdays.length || weekdays.includes(day.getUTCDay())) && !closed(day.toISOString().slice(0, 10))) left -= 1;
  }
  return endOfZonedDay(day.toISOString().slice(0, 10), timeZone)!;
}

/** قيمة datetime-local بتوقيت الشركة للحظة معينة */
export function utcToZonedLocal(date: Date, timeZone = APP_TIMEZONE): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** إنشاء المنسّق بطيء، وحساب أيام العمل يستدعيه كثيرًا */
const formatters = new Map<string, Intl.DateTimeFormat>();

function zonedParts(date: Date, timeZone: string) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

function tzOffsetMs(date: Date, timeZone: string) {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}
