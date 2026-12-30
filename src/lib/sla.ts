import { MAX_WALK_DAYS } from "@/lib/holidays";
import { zonedDay } from "@/lib/zoned-time";

/**
 * حساب المرشحين المتأخرين بأيام العمل السعودية (الأحد إلى الخميس) عدا الإجازات الرسمية،
 * حتى لا يظهر المرشح متأخرًا بسبب عطلة. closed: هل اليوم إجازة رسمية.
 */
type Closed = (day: string) => boolean;
const none: Closed = () => false;
const DAY = 24 * 3600 * 1000;
const WEEKEND = new Set(["Fri", "Sat"]);
const TIME_ZONE = process.env.APP_TIMEZONE || "Asia/Riyadh";

const weekday = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, weekday: "short" });
const isWorkday = (date: Date, closed: Closed) => !WEEKEND.has(weekday.format(date)) && !closed(zonedDay(date, TIME_ZONE));

export function slaDays(): number {
  const n = Number(process.env.STAGE_SLA_DAYS || 5);
  return Number.isInteger(n) && n > 0 && n <= 90 ? n : 5;
}

/** اللحظة التي تسبق now بعدد من أيام العمل */
export function subtractBusinessDays(now: Date, days: number, closed = none): Date {
  let t = now.getTime();
  for (let left = days, walked = 0; left > 0 && walked < MAX_WALK_DAYS; walked++) {
    if (isWorkday(new Date(t), closed)) left--;
    t -= DAY;
  }
  return new Date(t);
}

/**
 * اللحظة التي مضى بعدها عدد من أيام العمل حتى now. لا ترجع إلى الخلف مع مرور الوقت:
 * العطلة تُحسب كآخر لحظة عمل قبلها، فمن بلغ المدة يوم الخميس يبقى بالغًا لها يوم الجمعة.
 */
export function workingDaysCutoff(now: Date, days: number, closed = none): Date {
  const step = 15 * 60 * 1000;
  let t = now.getTime();
  let walked = 0;
  if (!isWorkday(now, closed)) {
    t = Math.floor(t / step) * step;
    // يومًا يومًا حتى يوم عمل، ثم إلى آخر لحظة فيه
    for (; !isWorkday(new Date(t), closed) && walked < MAX_WALK_DAYS; walked++) t -= DAY;
    while (isWorkday(new Date(t), closed)) t += step;
    t -= 1;
  }
  for (let left = days; left > 0; left--) {
    do {
      t -= DAY;
      walked++;
    } while (!isWorkday(new Date(t), closed) && walked < MAX_WALK_DAYS);
  }
  return new Date(t);
}

/** من دخل مرحلته قبل هذه اللحظة يُعد متأخرًا */
export const slaCutoff = (now: Date, closed = none) => subtractBusinessDays(now, slaDays(), closed);

/** أيام العمل الكاملة بين لحظتين */
export function businessDaysBetween(from: Date, to: Date, closed = none): number {
  let count = 0;
  for (let t = to.getTime(); t - DAY >= from.getTime(); t -= DAY) if (isWorkday(new Date(t), closed)) count++;
  return count;
}
