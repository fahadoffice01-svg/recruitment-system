export type Holiday = { id: string; companyId: string | null; nameAr: string; nameEn: string; startsOn: string; endsOn: string; yearly: boolean };

/** أطول إجازة واحدة */
export const MAX_HOLIDAY_DAYS = 31;
/** بعدها يتوقف حساب أيام العمل ولو كانت كلها إجازات، فلا يدور بلا نهاية */
export const MAX_WALK_DAYS = 1100;

const DAY = 86_400_000;
export const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(Date.parse(`${value}T00:00:00Z`) || 0).toISOString().startsWith(value);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;

/** المرة التي تشمل هذا اليوم أو تأتي بعده، وفارغ إن انتهت. السنوية تعود بالتاريخ الميلادي نفسه من سنتها الأولى */
export function occurrence({ startsOn, endsOn, yearly }: Pick<Holiday, "startsOn" | "endsOn" | "yearly">, day: string): { startsOn: string; endsOn: string } | null {
  if (endsOn >= day) return { startsOn, endsOn };
  if (!yearly) return null;
  // قد تعبر الإجازة رأس السنة، فنبدأ من السنة السابقة
  for (let y = Number(day.slice(0, 4)) - 1; ; y++) {
    const shift = y - Number(startsOn.slice(0, 4));
    const next = { startsOn: `${y}${startsOn.slice(4)}`, endsOn: `${Number(endsOn.slice(0, 4)) + shift}${endsOn.slice(4)}` };
    if (next.endsOn >= day) return next;
  }
}

export const covers = (holiday: Pick<Holiday, "startsOn" | "endsOn" | "yearly">, day: string) => (occurrence(holiday, day)?.startsOn ?? "9") <= day;

/** إجازات المجموعة تسري على كل شركة، وتضيف إليها الشركة ما يخصها */
export const holidayOn = (holidays: Holiday[], companyIds: (string | null)[], day: string) => holidays.find((h) => (h.companyId === null || companyIds.includes(h.companyId)) && covers(h, day));
