import { describe, expect, it } from "vitest";
import { proposeShortlist, shortlistStages } from "@/lib/shortlist";
import { answerPasses, isValidAnswer, screeningScore } from "@/lib/screening";

describe("screening answers", () => {
  it("validates answers by type", () => {
    expect(isValidAnswer({ type: "YES_NO", options: [], requiredAnswer: null }, "yes")).toBe(true);
    expect(isValidAnswer({ type: "YES_NO", options: [], requiredAnswer: null }, "maybe")).toBe(false);
    expect(isValidAnswer({ type: "NUMBER", options: [], requiredAnswer: null }, "3.5")).toBe(true);
    expect(isValidAnswer({ type: "NUMBER", options: [], requiredAnswer: null }, "-1")).toBe(false);
    expect(isValidAnswer({ type: "SINGLE_CHOICE", options: ["a", "b"], requiredAnswer: null }, "c")).toBe(false);
    expect(isValidAnswer({ type: "SHORT_TEXT", options: [], requiredAnswer: null }, "x".repeat(501))).toBe(false);
  });

  it("checks required answers", () => {
    expect(answerPasses({ type: "YES_NO", options: [], requiredAnswer: "yes" }, "no")).toBe(false);
    expect(answerPasses({ type: "NUMBER", options: [], requiredAnswer: "2" }, "2")).toBe(true);
    expect(answerPasses({ type: "NUMBER", options: [], requiredAnswer: "2" }, "1")).toBe(false);
    expect(answerPasses({ type: "SHORT_TEXT", options: [], requiredAnswer: "Riyadh" }, "riyadh ")).toBe(true);
    expect(answerPasses({ type: "SHORT_TEXT", options: [], requiredAnswer: null }, "x")).toBeNull();
  });
});

describe("match score", () => {
  const yes = { type: "YES_NO" as const, options: [], requiredAnswer: "yes", weight: 4 };
  const years = { type: "NUMBER" as const, options: [], requiredAnswer: "2", weight: 6 };

  it("weighs answers out of 100 and gives numbers below the target a partial share", () => {
    expect(screeningScore([{ question: yes, value: "yes" }, { question: years, value: "5" }])).toBe(100);
    expect(screeningScore([{ question: yes, value: "yes" }, { question: years, value: "1" }])).toBe(70);
    expect(screeningScore([{ question: yes, value: "no" }, { question: years, value: "0" }])).toBe(0);
  });

  it("ignores questions without weight and has no score when nothing is weighted", () => {
    expect(screeningScore([{ question: yes, value: "yes" }, { question: { ...years, weight: 0 }, value: "0" }])).toBe(100);
    expect(screeningScore([{ question: { ...yes, weight: 0 }, value: "yes" }])).toBeNull();
    expect(screeningScore([])).toBeNull();
  });

  it("never produces an invalid number from a bad required answer", () => {
    expect(screeningScore([{ question: { ...years, requiredAnswer: "abc" }, value: "5" }])).toBe(0);
    expect(screeningScore([{ question: { ...years, requiredAnswer: "0" }, value: "0" }])).toBe(100);
  });
});

describe("shortlist", () => {
  const ranked = [90, 80, 80, 60, null].map((score) => ({ score }));

  it("keeps everyone tied with the last place", () => {
    expect(proposeShortlist(ranked, { top: 1, min: 0 })).toHaveLength(1);
    expect(proposeShortlist(ranked, { top: 2, min: 0 })).toHaveLength(3);
    expect(proposeShortlist(ranked, { top: 10, min: 80 })).toHaveLength(3);
    expect(proposeShortlist(ranked, { top: 10, min: 0 })).toHaveLength(4);
  });

  it("never moves candidates straight to an offer", () => {
    expect(shortlistStages([{ kind: "SCREENING" }, { kind: "INTERVIEW" }]).next).toBeDefined();
    expect(shortlistStages([{ kind: "SCREENING" }, { kind: "OFFER" }]).next).toBeUndefined();
  });
});
