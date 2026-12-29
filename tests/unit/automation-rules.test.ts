import { describe, expect, it } from "vitest";
import { isRuleKey, ruleConfig } from "@/lib/automation-rules";

describe("ruleConfig", () => {
  it("uses the defaults when the company changed nothing", () => {
    expect(ruleConfig("job_low_applications")).toEqual({ mode: "AUTO", params: { days: 3, minApplications: 5 } });
  });
  it("suggests from the talent pool without ever offering to act on its own", () => {
    expect(ruleConfig("talent_match")).toEqual({ mode: "AUTO", params: { minPeople: 1 } });
    expect(ruleConfig("talent_match", { mode: "OFF", params: { minPeople: 0 } })).toEqual({ mode: "OFF", params: { minPeople: 1 } });
  });
  it("keeps saved values", () => {
    expect(ruleConfig("job_filled", { mode: "DELAYED", params: { delayHours: 48 } })).toEqual({ mode: "DELAYED", params: { delayHours: 48 } });
  });
  it("ignores modes the rule does not allow and values out of range", () => {
    expect(ruleConfig("job_low_applications", { mode: "SUGGEST", params: { days: 0, minApplications: "9", extra: 1 } })).toEqual({
      mode: "AUTO",
      params: { days: 3, minApplications: 5 },
    });
  });
});

describe("isRuleKey", () => {
  it("rejects unknown and inherited keys", () => {
    expect(isRuleKey("job_expired")).toBe(true);
    expect(isRuleKey("toString")).toBe(false);
    expect(isRuleKey("job_publish")).toBe(false);
  });
});
