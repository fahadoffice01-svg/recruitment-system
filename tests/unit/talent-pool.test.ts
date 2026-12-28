import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderEmail } from "@/lib/email-templates";
import { isLeaveToken, leaveToken } from "@/lib/talent-token";

const findMany = vi.fn();
vi.mock("@/lib/db", () => ({ db: { company: { findMany: () => findMany() } } }));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/interviews", () => ({ lockCandidate: vi.fn() }));
vi.mock("@/lib/jobs", () => ({ openJobsWhere: () => ({}) }));
vi.mock("@/lib/notify", () => ({}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, vars?: { name: string; months: number }) => (vars ? `${key}:${vars.name}:${vars.months}` : key),
  getFormatter: async () => ({ list: (names: string[]) => names.join("+") }),
}));

const { GROUP, addMonths, pooledWhere } = await import("@/lib/talent-pool");
const { chosenOption, poolOptions, uncovered } = await import("@/lib/talent-options");

const company = (id: string, talentPoolMonths: number) => ({ id, nameAr: id, nameEn: id, talentPoolMonths });
const form = (rows: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(rows)) data.set(k, v);
  return data;
};

describe("talent pool consent", () => {
  beforeEach(() => findMany.mockResolvedValue([company("a", 12), company("b", 6)]));

  it("offers the group only beside several companies, for the shortest of their durations", async () => {
    expect((await poolOptions("en")).map((o) => [o.target, o.months])).toEqual([["a", 12], ["b", 6], [GROUP, 6]]);
    findMany.mockResolvedValue([company("a", 12)]);
    expect((await poolOptions("en")).map((o) => o.target)).toEqual(["a"]);
  });
  it("records only a ticked box, and only the text the person saw", async () => {
    const [a] = await poolOptions("en");
    expect(await chosenOption(form({ poolTarget: "a", poolText: a.text }), "en")).toBeNull();
    expect(await chosenOption(form({ pool: "on", poolTarget: "a", poolText: a.text }), "en")).toEqual(a);
    // غيّرت الشركة المدة بعد فتح الصفحة
    findMany.mockResolvedValue([company("a", 24)]);
    expect(await chosenOption(form({ pool: "on", poolTarget: "a", poolText: a.text }), "en")).toBeNull();
    expect(await chosenOption(form({ pool: "on", poolTarget: "gone", poolText: a.text }), "en")).toBeNull();
  });
  it("does not ask again for what a current consent covers", async () => {
    const options = await poolOptions("en");
    expect(uncovered(options, [{ companyIds: ["a", "b"] }])).toEqual([]);
    expect(uncovered(options, [{ companyIds: ["a"] }]).map((o) => o.target)).toEqual(["b", GROUP]);
  });
  it("ends on the last day of a shorter month", () => {
    expect(addMonths(new Date("2026-08-31T10:00:00Z"), 6).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addMonths(new Date("2026-12-28T10:00:00Z"), 12).toISOString()).toBe("2027-12-28T10:00:00.000Z");
  });
  it("reaches only companies named in the consent, not one that joined later", async () => {
    const group = (await poolOptions("en")).at(-1)!;
    expect(group.companyIds).toEqual(["a", "b"]);
    expect(pooledWhere(["c"]).talentConsents?.some?.companyIds).toEqual({ hasSome: ["c"] });
    findMany.mockResolvedValue([company("a", 12), company("b", 6), company("c", 6)]);
    expect(uncovered(await poolOptions("en"), [group]).map((o) => o.target)).toEqual(["c", GROUP]);
  });
});

describe("leave link", () => {
  it("works for its own person only", () => {
    const token = leaveToken("p1", "secret");
    expect(isLeaveToken("p1", token, "secret")).toBe(true);
    expect(isLeaveToken("p2", token, "secret")).toBe(false);
    expect(isLeaveToken("p1", token, "other")).toBe(false);
    expect(isLeaveToken("p1", "", "secret")).toBe(false);
  });
  it("stays in the message whatever the template says", () => {
    const out = renderEmail({ subject: "s", body: "custom" }, { leave: "https://a.test/leave?p=1&t=2" }, "en", { company: "c", linkLabel: "Open", leaveLabel: "Leave" });
    expect(out.html).toContain('href="https://a.test/leave?p=1&amp;t=2"');
    expect(out.text).toContain("Leave: https://a.test/leave?p=1&t=2");
  });
});
