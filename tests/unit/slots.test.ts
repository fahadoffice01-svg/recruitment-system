import { describe, expect, it } from "vitest";
import { commonSlots, timeToMinute, type Person } from "@/lib/slots";

const TZ = "Asia/Riyadh";
// الأحد 3 يناير 2027
const at = (local: string) => new Date(`${local}:00+03:00`);
const day = (weekday: number, startMinute: number, endMinute: number) => ({ weekday, startMinute, endMinute });
const slots = (people: Person[], extra: Partial<Parameters<typeof commonSlots>[0]> = {}) =>
  commonSlots({ from: at("2027-01-03T00:00"), until: at("2027-01-03T23:59"), durationMinutes: 60, people, timeZone: TZ, ...extra }).map((d) => d.toISOString());

describe("shared interview slots", () => {
  it("offers only times when every interviewer works", () => {
    const people = [
      { windows: [day(0, 540, 720)], busy: [] },
      { windows: [day(0, 615, 900)], busy: [] },
    ];
    // 10:15 إلى 12:00 مشتركة، فتبدأ المواعيد من 10:30
    expect(slots(people)).toEqual([at("2027-01-03T10:30").toISOString(), at("2027-01-03T11:00").toISOString()]);
    expect(slots([people[0], { windows: [day(1, 540, 1020)], busy: [] }])).toEqual([]);
    expect(slots([])).toEqual([]);
  });

  it("skips busy times but allows back-to-back interviews", () => {
    const busy = [{ start: at("2027-01-03T10:00"), end: at("2027-01-03T11:00") }];
    expect(slots([{ windows: [day(0, 540, 720)], busy }])).toEqual([at("2027-01-03T09:00").toISOString(), at("2027-01-03T11:00").toISOString()]);
  });

  it("respects the notice period, the last day and daylight saving", () => {
    const people = [{ windows: [day(0, 540, 660)], busy: [] }];
    expect(slots(people, { from: at("2027-01-03T09:10") })).toEqual([at("2027-01-03T09:30").toISOString(), at("2027-01-03T10:00").toISOString()]);
    expect(slots(people, { until: at("2027-01-10T23:59") })).toHaveLength(6);
    // نيويورك تتقدم ساعة في 14 مارس 2027: التاسعة محليًا هي 13:00 UTC
    expect(slots(people, { from: new Date("2027-03-14T05:00:00Z"), until: new Date("2027-03-15T03:00:00Z"), timeZone: "America/New_York" })[0]).toBe("2027-03-14T13:00:00.000Z");
  });

  it("offers nothing on a public holiday", () => {
    const people = [{ windows: [day(0, 540, 660)], busy: [] }];
    const closed = (d: string) => d === "2027-01-03";
    expect(slots(people, { until: at("2027-01-10T23:59"), closed })).toEqual([at("2027-01-10T09:00").toISOString(), at("2027-01-10T09:30").toISOString(), at("2027-01-10T10:00").toISOString()]);
  });

  it("reads only valid times", () => {
    expect(timeToMinute("09:30")).toBe(570);
    expect(timeToMinute("24:00")).toBeNull();
    expect(timeToMinute("")).toBeNull();
  });
});
