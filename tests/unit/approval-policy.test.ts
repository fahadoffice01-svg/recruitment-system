import { describe, expect, it } from "vitest";
import { isAboveRange, selectPolicy } from "@/lib/approval-policy";

const policy = (id: string, over = {}) => ({ id, priority: 10, createdAt: new Date(0), departmentId: null, minSalary: null, minOpenings: null, aboveRange: false, ...over });
const facts = { departmentId: "it", salary: 20000, currency: "SAR", openings: 2, aboveRange: false };

describe("selectPolicy", () => {
  it("returns null when nothing matches", () => {
    expect(selectPolicy([policy("a", { departmentId: "hr" }), policy("b", { minSalary: 20001 }), policy("c", { minOpenings: 3 })], facts)).toBeNull();
  });
  it("includes the thresholds themselves", () => {
    expect(selectPolicy([policy("a", { minSalary: 20000, minOpenings: 2 })], facts)?.id).toBe("a");
  });
  it("checks lower priority numbers first, then older chains", () => {
    expect(selectPolicy([policy("late"), policy("first", { priority: 1 })], facts)?.id).toBe("first");
    expect(selectPolicy([policy("new", { createdAt: new Date(5) }), policy("old")], facts)?.id).toBe("old");
  });
  it("does not let another currency slip under the salary threshold", () => {
    expect(selectPolicy([policy("a", { minSalary: 50000 })], { ...facts, currency: "USD" })?.id).toBe("a");
  });
  it("treats a missing salary or headcount as below the threshold", () => {
    expect(selectPolicy([policy("a", { minSalary: 1 })], { ...facts, salary: null })).toBeNull();
    expect(selectPolicy([policy("a", { minOpenings: 1 })], { ...facts, openings: null })).toBeNull();
  });
  it("puts above-range chains first, and only for offers above the range", () => {
    const chains = [policy("usual", { priority: 1 }), policy("above", { priority: 50, aboveRange: true })];
    expect(selectPolicy(chains, facts)?.id).toBe("usual");
    expect(selectPolicy(chains, { ...facts, aboveRange: true })?.id).toBe("above");
  });
});

describe("isAboveRange", () => {
  const range = { salaryMax: 20000, salaryCurrency: "SAR" };
  it("allows the maximum itself", () => {
    expect(isAboveRange(range, 20000, "SAR")).toBe(false);
    expect(isAboveRange(range, 20001, "SAR")).toBe(true);
  });
  it("treats another currency as above, and a job without a maximum as open", () => {
    expect(isAboveRange(range, 5000, "USD")).toBe(true);
    expect(isAboveRange({ ...range, salaryMax: null }, 999999, "USD")).toBe(false);
  });
});
