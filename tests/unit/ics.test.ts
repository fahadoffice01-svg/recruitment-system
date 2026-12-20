import { describe, expect, it } from "vitest";
import { buildIcs } from "@/lib/ics";

const base = {
  uid: "abc@recruitment",
  start: new Date("2026-12-21T07:00:00Z"),
  durationMinutes: 90,
  location: "Riyadh; HQ, floor 3",
  description: "",
  updatedAt: new Date("2026-12-20T00:00:00Z"),
};

describe("ICS", () => {
  it("writes UTC times, end time and escapes text", () => {
    const ics = buildIcs({ ...base, title: "Interview" });
    expect(ics).toContain("DTSTART:20261221T070000Z");
    expect(ics).toContain("DTEND:20261221T083000Z");
    expect(ics).toContain("LOCATION:Riyadh\\; HQ\\, floor 3");
    expect(ics).toContain("METHOD:PUBLISH");
    expect(ics.endsWith("\r\n")).toBe(true);
  });

  it("folds long lines at 75 bytes without breaking Arabic letters", () => {
    const ics = buildIcs({ ...base, title: "مقابلة تقنية لوظيفة مهندس بنية تحتية سحابية في فريق المنصات".repeat(2) });
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("SUMMARY:مقابلة تقنية");
  });

  it("marks cancelled events", () => {
    const ics = buildIcs({ ...base, title: "x", cancelled: true });
    expect(ics).toContain("METHOD:CANCEL");
    expect(ics).toContain("STATUS:CANCELLED");
  });
});
