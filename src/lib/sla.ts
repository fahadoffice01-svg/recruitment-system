/**
 * حساب المرشحين المتأخرين بأيام العمل السعودية (الأحد إلى الخميس)،
 * حتى لا يظهر المرشح متأخرًا بسبب عطلة نهاية الأسبوع.
 */
const DAY = 24 * 3600 * 1000;
const WEEKEND = new Set(["Fri", "Sat"]);
const TIME_ZONE = process.env.APP_TIMEZONE || "Asia/Riyadh";

const weekday = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, weekday: "short" });
const isWorkday = (date: Date) => !WEEKEND.has(weekday.format(date));

export function slaDays(): number {
  const n = Number(process.env.STAGE_SLA_DAYS || 5);
  return Number.isInteger(n) && n > 0 && n <= 90 ? n : 5;
}

/** اللحظة التي تسبق now بعدد من أيام العمل */
export function subtractBusinessDays(now: Date, days: number): Date {
  let t = now.getTime();
  for (let left = days; left > 0; ) {
    if (isWorkday(new Date(t))) left--;
    t -= DAY;
  }
  return new Date(t);
}

/**
 * اللحظة التي مضى بعدها عدد من أيام العمل حتى now. لا ترجع إلى الخلف مع مرور الوقت:
 * العطلة تُحسب كآخر لحظة عمل قبلها، فمن بلغ المدة يوم الخميس يبقى بالغًا لها يوم الجمعة.
 */
export function workingDaysCutoff(now: Date, days: number): Date {
  const step = 15 * 60 * 1000;
  let t = now.getTime();
  if (!isWorkday(now)) {
    t = Math.floor(t / step) * step;
    while (!isWorkday(new Date(t - 1))) t -= step;
    t -= 1;
  }
  for (let left = days; left > 0; left--) {
    do t -= DAY;
    while (!isWorkday(new Date(t)));
  }
  return new Date(t);
}

/** من دخل مرحلته قبل هذه اللحظة يُعد متأخرًا */
export const slaCutoff = (now: Date) => subtractBusinessDays(now, slaDays());

export const isStuck = (stageEnteredAt: Date, now: Date) => stageEnteredAt < slaCutoff(now);

/** أيام العمل الكاملة بين لحظتين */
export function businessDaysBetween(from: Date, to: Date): number {
  let count = 0;
  for (let t = to.getTime(); t - DAY >= from.getTime(); t -= DAY) if (isWorkday(new Date(t))) count++;
  return count;
}
