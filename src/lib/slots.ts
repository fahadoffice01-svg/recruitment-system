import { APP_TIMEZONE, utcToZonedLocal, zonedLocalToUtc } from "@/lib/zoned-time";

export type Window = { weekday: number; startMinute: number; endMinute: number };
export type Range = { start: Date; end: Date };
export type Person = { windows: Window[]; busy: Range[] };

/** يبدأ كل موعد عند تمام الساعة أو نصفها */
export const SLOT_STEP_MINUTES = 30;
/** أقل مهلة بين الحجز والمقابلة، وآخر وقت يغيّر فيه المتقدم موعده بنفسه */
export const MIN_NOTICE_MS = 24 * 3_600_000;

export const overlaps = (a: Range, b: Range) => a.start < b.end && b.start < a.end;

const pad = (n: number) => String(n).padStart(2, "0");
export const minuteToTime = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
export function timeToMinute(value: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** المواعيد التي يتفرغ لها الجميع معًا، بين from وuntil، ضمن أوقات كل منهم بتوقيت الشركة. closed: الإجازات الرسمية */
export function commonSlots({ from, until, durationMinutes, people, timeZone = APP_TIMEZONE, closed = () => false }: { from: Date; until: Date; durationMinutes: number; people: Person[]; timeZone?: string; closed?: (day: string) => boolean }): Date[] {
  if (!people.length) return [];
  const busy = people.flatMap((p) => p.busy);
  const slots: Date[] = [];
  const lastDay = utcToZonedLocal(until, timeZone).slice(0, 10);
  const day = new Date(`${utcToZonedLocal(from, timeZone).slice(0, 10)}T00:00:00Z`);
  for (; day.toISOString().slice(0, 10) <= lastDay; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    if (closed(date)) continue;
    const windows = people.map((p) => p.windows.find((w) => w.weekday === day.getUTCDay()));
    if (windows.some((w) => !w)) continue;
    const opens = Math.max(...windows.map((w) => w!.startMinute));
    const closes = Math.min(...windows.map((w) => w!.endMinute));
    for (let m = Math.ceil(opens / SLOT_STEP_MINUTES) * SLOT_STEP_MINUTES; m + durationMinutes <= closes; m += SLOT_STEP_MINUTES) {
      const start = zonedLocalToUtc(`${date}T${minuteToTime(m)}`, timeZone);
      if (!start) continue;
      const slot = { start, end: new Date(start.getTime() + durationMinutes * 60_000) };
      if (slot.start >= from && slot.end <= until && !busy.some((b) => overlaps(slot, b))) slots.push(start);
    }
  }
  return slots;
}
