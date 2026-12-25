import { describe, expect, it } from "vitest";
import { isFeedbackLocked, overallScore, summarizeScores, visibleFeedbacks, weightedAverage } from "@/lib/scorecard";

const panel = (submitted: string[], status = "SCHEDULED") => ({
  status,
  interviewers: [{ userId: "a" }, { userId: "b" }],
  feedbacks: submitted.map((interviewerId) => ({ interviewerId })),
});
const score = (name: string, value: number | null, weight = 1) => ({ nameAr: name, nameEn: name, score: value, weight });

describe("visibleFeedbacks", () => {
  it("hides colleagues' feedback from a panelist who has not submitted", () => {
    expect(visibleFeedbacks(panel(["b"]), "a")).toHaveLength(0);
  });
  it("shows it after the panelist submits", () => {
    expect(visibleFeedbacks(panel(["a", "b"]), "a")).toHaveLength(2);
  });
  it("shows it to HR outside the panel", () => {
    expect(visibleFeedbacks(panel(["b"]), "hr")).toHaveLength(1);
  });
  it("shows it when the interview can no longer be rated", () => {
    expect(visibleFeedbacks(panel(["b"], "CANCELLED"), "a")).toHaveLength(1);
  });
});

describe("isFeedbackLocked", () => {
  it("locks only when both the user and a colleague have submitted", () => {
    expect(isFeedbackLocked(panel(["a"]), "a")).toBe(false);
    expect(isFeedbackLocked(panel(["b"]), "a")).toBe(false);
    expect(isFeedbackLocked(panel(["a", "b"]), "a")).toBe(true);
  });
});

describe("scores", () => {
  it("leaves 'not assessed' out of the average", () => {
    expect(weightedAverage([{ score: 5, weight: 1 }, { score: null, weight: 5 }, { score: 2, weight: 1 }])).toBe(3.5);
    expect(weightedAverage([{ score: null, weight: 1 }])).toBeNull();
  });
  it("gives heavier criteria more say and every interviewer the same say", () => {
    expect(weightedAverage([score("Technical", 5, 3), score("Teamwork", 1)])).toBe(4);
    expect(overallScore([{ scores: [score("Technical", 5, 3), score("Teamwork", 1)] }, { scores: [score("Technical", 2, 3), score("Teamwork", null)] }, { scores: [] }])).toBe(3);
    expect(overallScore([{ scores: [] }])).toBeNull();
  });
  it("summarizes each criterion across interviewers", () => {
    const summary = summarizeScores([
      { scores: [score("Technical", 5), score("Teamwork", null)] },
      { scores: [score("Technical", 2), score("Teamwork", null)] },
      { scores: [] },
    ]);
    expect(summary).toEqual([
      { nameAr: "Technical", nameEn: "Technical", weight: 1, average: 3.5, count: 2, min: 2, max: 5 },
      { nameAr: "Teamwork", nameEn: "Teamwork", weight: 1, average: null, count: 0, min: null, max: null },
    ]);
  });
});
