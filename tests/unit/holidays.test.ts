import { describe, expect, it, vi } from "vitest";
import { covers, daysBetween, holidayOn, isDay, occurrence, type Holiday } from "@/lib/holidays";
import { endOfWorkingDay } from "@/lib/zoned-time";

const holiday = (startsOn: string, endsOn = startsOn, extra: Partial<Holiday> = {}): Holiday => ({ id: startsOn, companyId: null, nameAr: "إ", nameEn: "H", startsOn, endsOn, yearly: false, ...extra });
const rows = [holiday("2027-03-09", "2027-03-12"), holiday("2026-09-23", "2026-09-23", { yearly: true }), holiday("2027-01-05", "2027-01-05", { companyId: "b" })];
vi.mock("@/lib/db", () => ({ db: { holiday: { findMany: async () => rows } } }));
const { loadHolidays } = await import("@/lib/company-settings");

describe("public holidays", () => {
  it("repeats a yearly holiday from its first year on, also across new year", () => {
    const national = rows[1];
    expect(covers(national, "2027-09-23")).toBe(true);
    expect(covers(national, "2025-09-23")).toBe(false);
    expect(occurrence(national, "2026-09-24")).toEqual({ startsOn: "2027-09-23", endsOn: "2027-09-23" });
    const newYear = holiday("2026-12-31", "2027-01-02", { yearly: true });
    expect(["2028-12-30", "2028-12-31", "2029-01-02", "2029-01-03"].map((d) => covers(newYear, d))).toEqual([false, true, true, false]);
    expect(occurrence(rows[0], "2027-03-13")).toBeNull();
  });
  it("applies the group's holidays to every company and a company's to itself", () => {
    expect(holidayOn(rows, ["a"], "2027-03-10")).toBe(rows[0]);
    expect(holidayOn(rows, ["a"], "2027-01-05")).toBeUndefined();
    expect(holidayOn(rows, ["a", "b"], "2027-01-05")).toBe(rows[2]);
  });
  it("splits a time condition only for companies with their own holidays", async () => {
    const { perCompany } = await loadHolidays();
    const where = perCompany((closed) => ({ rating: closed("2027-01-05") ? 1 : 0 }));
    expect(where).toEqual({ OR: [{ AND: [{ job: { companyId: { notIn: ["b"] } } }, { rating: 0 }] }, { AND: [{ job: { companyId: "b" } }, { rating: 1 }] }] });
  });
  it("moves an offer deadline past the holiday", () => {
    const closed = (day: string) => !!holidayOn(rows, ["a"], day);
    // الأحد 7 مارس 2027 + 3 أيام عمل: الإثنين، ثم الأحد والإثنين بعد العيد
    expect(endOfWorkingDay(new Date("2027-03-07T09:00:00Z"), 3, [0, 1, 2, 3, 4], "Asia/Riyadh", closed).toISOString()).toBe("2027-03-15T20:59:59.000Z");
    expect(endOfWorkingDay(new Date("2027-03-07T09:00:00Z"), 3, [], "Asia/Riyadh", () => true).getTime()).toBeGreaterThan(0);
  });
  it("reads only real dates", () => {
    expect(isDay("2027-02-28")).toBe(true);
    for (const bad of ["2027-02-30", "2027-13-01", "27-01-01", ""]) expect(isDay(bad), bad).toBe(false);
    expect(daysBetween("2027-03-09", "2027-03-12")).toBe(4);
  });
});
