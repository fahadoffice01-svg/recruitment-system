import { describe, expect, it } from "vitest";
import { answerPasses, isValidAnswer } from "@/lib/screening";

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
