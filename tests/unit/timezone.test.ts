import { describe, expect, it } from "vitest";
import { utcToZonedLocal, zonedLocalToUtc } from "@/lib/pipeline";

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
