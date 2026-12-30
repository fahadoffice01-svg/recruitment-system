import { afterEach, describe, expect, it, vi } from "vitest";
import { businessDaysBetween, slaCutoff, slaDays, subtractBusinessDays, workingDaysCutoff } from "@/lib/sla";

const at = (iso: string) => new Date(`${iso}T12:00:00+03:00`);

describe("stage SLA in Saudi workdays (Sunday to Thursday)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("skips Friday and Saturday", () => {
    // الأحد 20 ديسمبر 2026: يوم عمل واحد منذ الخميس 17
    expect(businessDaysBetween(at("2026-12-17"), at("2026-12-20"))).toBe(1);
    expect(businessDaysBetween(at("2026-12-20"), at("2026-12-24"))).toBe(4);
    expect(businessDaysBetween(at("2026-12-17"), at("2026-12-24"))).toBe(5);
  });

  it("ignores partial days", () => {
    expect(businessDaysBetween(new Date("2026-12-21T09:00:00Z"), new Date("2026-12-22T08:00:00Z"))).toBe(0);
  });

  it("marks a candidate stuck only past the cutoff, and never with fewer days than the limit", () => {
    const now = at("2026-12-24");
    expect(at("2026-12-20") < slaCutoff(now)).toBe(false);
    expect(at("2026-12-16") < slaCutoff(now)).toBe(true);
    for (let h = 0; h < 24 * 21; h++) {
      const n = new Date(now.getTime() + h * 3600_000);
      expect(businessDaysBetween(slaCutoff(n), n)).toBe(slaDays());
    }
  });

  it("reads the limit from the environment and falls back when invalid", () => {
    vi.stubEnv("STAGE_SLA_DAYS", "3");
    expect(slaDays()).toBe(3);
    vi.stubEnv("STAGE_SLA_DAYS", "abc");
    expect(slaDays()).toBe(5);
    expect(subtractBusinessDays(at("2026-12-24"), 1)).toEqual(at("2026-12-23"));
  });
});

describe("workingDaysCutoff", () => {
  const riyadh = (iso: string) => new Date(`${iso}+03:00`);
  it("does not count public holidays", () => {
    // الأربعاء 23 إجازة: من الخميس 24 يومان إلى الإثنين 21
    const closed = (day: string) => day === "2026-12-23";
    expect(workingDaysCutoff(riyadh("2026-12-24T10:00:00"), 2, closed)).toEqual(riyadh("2026-12-21T10:00:00"));
    // في الإجازة نفسها تُحسب آخر لحظة عمل قبلها
    expect(workingDaysCutoff(riyadh("2026-12-23T10:00:00"), 1, closed)).toEqual(riyadh("2026-12-21T23:59:59.999"));
    expect(businessDaysBetween(at("2026-12-21"), at("2026-12-24"), closed)).toBe(2);
  });
  it("ends even if every day is a holiday", () => {
    for (const f of [workingDaysCutoff, subtractBusinessDays]) expect(f(at("2026-12-23"), 5, () => true).getTime()).toBeLessThan(at("2024-01-01").getTime());
  });
  it("skips the weekend", () => {
    // الأحد 10 صباحًا ناقص يوم عمل = الخميس 10 صباحًا
    expect(workingDaysCutoff(riyadh("2026-12-27T10:00:00"), 1)).toEqual(riyadh("2026-12-24T10:00:00"));
    expect(workingDaysCutoff(riyadh("2026-12-23T10:00:00"), 2)).toEqual(riyadh("2026-12-21T10:00:00"));
  });
  it("never moves backwards as time passes, holidays included", () => {
    const eid = (day: string) => day >= "2026-12-23" && day <= "2026-12-28";
    for (const closed of [undefined, eid]) for (const days of [1, 2, 5]) {
      let last = 0;
      for (let t = riyadh("2026-12-20T00:00:00").getTime(); t < riyadh("2027-01-05T00:00:00").getTime(); t += 1_800_000) {
        const cutoff = workingDaysCutoff(new Date(t), days, closed).getTime();
        expect(cutoff).toBeGreaterThanOrEqual(last);
        last = cutoff;
      }
    }
  });
});
