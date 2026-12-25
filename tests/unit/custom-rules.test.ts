import { describe, expect, it } from "vitest";
import { CUSTOM_EVENTS, customRuleSchema, nextOpenStage, parseConditions } from "@/lib/custom-rules";

const rule = { nameAr: "قاعدة", nameEn: "Rule", event: "APPLICATION_RECEIVED", waitDays: null, conditions: {}, action: "NOTIFY_TEAM", tag: null, mode: "SUGGEST" };
const valid = (patch: object) => customRuleSchema.safeParse({ ...rule, ...patch }).success;

describe("customRuleSchema", () => {
  it("accepts a rule from the lists", () => {
    expect(valid({})).toBe(true);
    expect(valid({ event: "STAGE_WAITING", waitDays: 3, conditions: { stageKind: "INTERVIEW", minScore: 60 } })).toBe(true);
    expect(valid({ action: "ADD_TAG", tag: "مميز" })).toBe(true);
  });
  it("refuses actions and modes that are not on the lists", () => {
    for (const action of ["REJECT", "SEND_OFFER", "HIRE"]) expect(valid({ action })).toBe(false);
    expect(valid({ mode: "OFF" })).toBe(false);
  });
  it("refuses an action the event does not allow", () => {
    expect(valid({ event: "STAGE_ENTERED", action: "MOVE_NEXT" })).toBe(false);
    expect(valid({ event: "STAGE_WAITING", waitDays: 2, action: "MOVE_NEXT" })).toBe(false);
  });
  it("never lets a stage event move a candidate, so rules cannot chain", () => {
    for (const event of ["STAGE_ENTERED", "STAGE_WAITING"] as const) expect(CUSTOM_EVENTS[event].actions).not.toContain("MOVE_NEXT");
  });
  it("requires the days and the tag only where they are used", () => {
    expect(valid({ event: "STAGE_WAITING" })).toBe(false);
    expect(valid({ waitDays: 3 })).toBe(false);
    expect(valid({ action: "ADD_TAG" })).toBe(false);
    expect(valid({ tag: "x" })).toBe(false);
  });
  it("refuses conditions that do not fit the event or are unknown", () => {
    expect(valid({ conditions: { minInterview: 4 } })).toBe(false);
    expect(valid({ conditions: { stageKind: "INTERVIEW" } })).toBe(false);
    expect(valid({ conditions: { nationality: "x" } })).toBe(false);
    expect(valid({ conditions: { minScore: 101 } })).toBe(false);
  });
});

describe("parseConditions", () => {
  it("returns null for a shape it does not know, so the rule matches nobody", () => {
    expect(parseConditions({ minScore: 50 })).toEqual({ minScore: 50 });
    expect(parseConditions({ minScore: 50, other: 1 })).toBeNull();
    expect(parseConditions(null)).toBeNull();
  });
});

describe("nextOpenStage", () => {
  const stages = [
    { order: 2, kind: "OFFER" },
    { order: 0, kind: "SCREENING" },
    { order: 1, kind: "INTERVIEW" },
  ];
  it("returns the next stage and stops before the offer", () => {
    expect(nextOpenStage(stages, 0)?.order).toBe(1);
    expect(nextOpenStage(stages, 1)).toBeUndefined();
    expect(nextOpenStage(stages, 2)).toBeUndefined();
  });
});
