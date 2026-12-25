import { describe, expect, it, vi } from "vitest";

const rules = { group: [{ key: "offer_expiry", mode: "AUTO", params: { validDays: 7 } }], company: [{ companyId: "b", key: "offer_expiry", mode: "OFF", params: { validDays: 2 } }] };
const windows = [
  { companyId: null, weekday: 0, startMinute: 540, endMinute: 1020 },
  { companyId: "b", weekday: 6, startMinute: 600, endMinute: 900 },
];
vi.mock("@/lib/db", () => ({
  db: {
    automationRule: { findMany: async () => rules.group, findUnique: async ({ where }: { where: { key: string } }) => rules.group.find((r) => r.key === where.key) ?? null },
    companyAutomationRule: {
      findMany: async () => rules.company,
      findUnique: async ({ where: { companyId_key: k } }: { where: { companyId_key: { companyId: string; key: string } } }) => rules.company.find((r) => r.key === k.key && r.companyId === k.companyId) ?? null,
    },
    availabilityWindow: { findMany: async () => windows },
  },
}));
const { jobsUnder, loadHours, loadRules, ruleFor } = await import("@/lib/company-settings");

describe("company settings", () => {
  it("uses the company's own rule, then the group's, then the built-in default", async () => {
    expect(await ruleFor("offer_expiry", "b")).toMatchObject({ mode: "OFF", params: { validDays: 2 }, own: true });
    expect(await ruleFor("offer_expiry", "a")).toMatchObject({ mode: "AUTO", params: { validDays: 7 }, own: false });
    expect(await ruleFor("job_filled", "b")).toMatchObject({ mode: "AUTO", params: { delayHours: 24 }, own: false });
  });
  it("covers every job once: the group's rule leaves out companies with their own", async () => {
    const all = (await loadRules()).offer_expiry;
    expect(all.map((r) => jobsUnder(r, all))).toEqual([{ companyId: { notIn: ["b"] } }, { companyId: "b" }]);
    const inherited = (await loadRules()).job_filled;
    expect(inherited.map((r) => jobsUnder(r, inherited))).toEqual([{ companyId: { notIn: [] } }]);
  });
  it("replaces the group's working week as a whole", async () => {
    const hoursOf = await loadHours(["a", "b", null]);
    expect(hoursOf("b")).toMatchObject({ own: true, hours: [{ weekday: 6 }] });
    expect(hoursOf("a")).toMatchObject({ own: false, hours: [{ weekday: 0 }] });
    expect(hoursOf(null)).toMatchObject({ own: false, hours: [{ weekday: 0 }] });
  });
});
