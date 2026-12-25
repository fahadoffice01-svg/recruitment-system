import { describe, expect, it } from "vitest";
import { utcToZonedLocal, endOfZonedDay, zonedLocalToUtc } from "@/lib/pipeline";
import { endOfWorkingDay } from "@/lib/zoned-time";

describe("company time zone", () => {
  it("converts Riyadh wall time to UTC and back", () => {
    const utc = zonedLocalToUtc("2026-12-21T10:00", "Asia/Riyadh");
    expect(utc?.toISOString()).toBe("2026-12-21T07:00:00.000Z");
    expect(utcToZonedLocal(utc!, "Asia/Riyadh")).toBe("2026-12-21T10:00");
  });

  it("handles daylight saving zones", () => {
    expect(zonedLocalToUtc("2026-07-01T09:30", "Europe/London")?.toISOString()).toBe("2026-07-01T08:30:00.000Z");
    expect(zonedLocalToUtc("2026-01-01T09:30", "Europe/London")?.toISOString()).toBe("2026-01-01T09:30:00.000Z");
  });

  it("rejects malformed input", () => {
    expect(zonedLocalToUtc("tomorrow")).toBeNull();
  });
});

describe("endOfZonedDay", () => {
  it("ends the day in the company's time zone", () => {
    expect(endOfZonedDay("2026-01-05", "Asia/Riyadh")?.toISOString()).toBe("2026-01-05T20:59:59.000Z");
    expect(endOfZonedDay("2026-01-05", "America/New_York")?.toISOString()).toBe("2026-01-06T04:59:59.000Z");
  });
});

describe("endOfWorkingDay", () => {
  const week = [0, 1, 2, 3, 4];
  it("skips the weekend and ends at the last second of the day", () => {
    // الأربعاء 23 ديسمبر: الخميس ثم الأحد
    expect(endOfWorkingDay(new Date("2026-12-23T09:00:00Z"), 2, week, "Asia/Riyadh").toISOString()).toBe("2026-12-27T20:59:59.000Z");
  });
  it("starts from the local day, not the UTC day", () => {
    // 22:30 UTC الأربعاء هو الخميس في الرياض
    expect(endOfWorkingDay(new Date("2026-12-23T22:30:00Z"), 1, week, "Asia/Riyadh").toISOString()).toBe("2026-12-27T20:59:59.000Z");
  });
  it("counts every day when no working days are set", () => {
    expect(endOfWorkingDay(new Date("2026-12-24T09:00:00Z"), 1, [], "Asia/Riyadh").toISOString()).toBe("2026-12-25T20:59:59.000Z");
  });
});
