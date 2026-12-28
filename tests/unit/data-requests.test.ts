import { describe, expect, it } from "vitest";
import { canClose, canExtend, dueDate, endOfDayAfter, isOverdue, isReceivedDay } from "@/lib/data-request-rules";
import { closeRequestSchema, extendRequestSchema, externalRequestSchema } from "@/lib/validation";

const tz = "Asia/Riyadh";
const open = { outcome: null, dueAt: new Date("2027-01-28T20:59:59Z"), extendedAt: null, verifiedAt: null };

describe("data request deadline", () => {
  it("counts 30 calendar days from the day the request arrived, to the end of the last day", () => {
    expect(dueDate("2026-12-29", tz).toISOString()).toBe("2027-01-28T20:59:59.000Z");
    expect(endOfDayAfter("2027-01-28", 30, tz).toISOString()).toBe("2027-02-27T20:59:59.000Z");
  });
  it("accepts an arrival day up to today in the company's time zone", () => {
    // 22:00 UTC هي الواحدة صباح اليوم التالي في الرياض
    const now = new Date("2026-12-28T22:00:00Z");
    expect(isReceivedDay("2026-12-29", now, tz)).toBe(true);
    expect(isReceivedDay("2026-12-30", now, tz)).toBe(false);
    expect(isReceivedDay("2025-01-01", now, tz)).toBe(false);
  });
  it("extends once, and only before the deadline passes", () => {
    const before = new Date("2027-01-28T20:00:00Z");
    const after = new Date("2027-01-28T21:00:00Z");
    expect(canExtend(open, before)).toBe(true);
    expect(canExtend(open, after)).toBe(false);
    expect(canExtend({ ...open, extendedAt: before }, before)).toBe(false);
    expect(isOverdue(open, after)).toBe(true);
    expect(isOverdue({ ...open, outcome: "DONE" }, after)).toBe(false);
    expect(extendRequestSchema(30).safeParse({ days: "31", reason: "x".repeat(20) }).success).toBe(false);
  });
  it("acts only on a verified identity, but may refuse without one", () => {
    expect(canClose(open, "DONE")).toBe(false);
    expect(canClose(open, "PARTIAL")).toBe(false);
    expect(canClose(open, "REFUSED")).toBe(true);
    expect(canClose({ ...open, verifiedAt: new Date() }, "DONE")).toBe(true);
    expect(canClose({ ...open, outcome: "DONE" }, "REFUSED")).toBe(false);
  });
  it("needs a written reply, and only outcomes a person decides", () => {
    expect(closeRequestSchema.safeParse({ outcome: "REFUSED", reply: "   short " }).success).toBe(false);
    expect(closeRequestSchema.safeParse({ outcome: "ACCOUNT_DELETED", reply: "x".repeat(20) }).success).toBe(false);
    expect(externalRequestSchema.safeParse({ type: "ACCESS", channel: "ACCOUNT", requester: "abc", received: "2026-12-29", details: "x".repeat(20) }).success).toBe(false);
  });
});
