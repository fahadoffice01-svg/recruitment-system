import { afterEach, describe, expect, it, vi } from "vitest";
import { businessDaysBetween, isStuck, slaCutoff, slaDays, subtractBusinessDays } from "@/lib/sla";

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
    expect(isStuck(at("2026-12-20"), now)).toBe(false);
    expect(isStuck(at("2026-12-16"), now)).toBe(true);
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
