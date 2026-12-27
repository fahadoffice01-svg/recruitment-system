import { describe, expect, it } from "vitest";
import { averageDays, mergeTallies, slowestStage, stageSpans, stored, tallyOf, type TallyApplication, type TallyEvent } from "@/lib/job-tally";
import { cleanSource } from "@/lib/source";

const DAY = 86_400_000;
const at = (day: number) => new Date(Date.UTC(2027, 0, 1) + day * DAY);
const event = (day: number, action: string, metadata: unknown = null): TallyEvent => ({ action, createdAt: at(day), metadata });
const moved = (day: number, from: string | null, to: string) => event(day, "application.stage_changed", { from, to });
const stages = { first: "screen", offer: "offer" };
const days = (events: TallyEvent[]) => stageSpans(at(0), events, stages).map(([id, ms]) => [id, ms / DAY]);
const app = (over: Partial<TallyApplication> = {}): TallyApplication => ({ status: "ACTIVE", source: null, rejectionReason: null, submittedAt: at(0), offer: null, interviewed: false, events: [], ...over });

describe("time in each stage", () => {
  it("follows moves, the sent offer and the hire, whatever the order of the log rows", () => {
    const events = [event(9, "offer.accepted"), moved(2, "screen", "interview"), event(7, "offer.sent")];
    expect(days(events)).toEqual([["screen", 2], ["interview", 5], ["offer", 2]]);
  });
  it("does not count a stage the candidate is still in", () => {
    expect(days([moved(3, "screen", "interview")])).toEqual([["screen", 3]]);
    expect(days([])).toEqual([]);
  });
  it("stops at a rejection and starts again when reopened, so the gap is not time in a stage", () => {
    expect(days([event(1, "application.rejected"), event(20, "application.reopened"), moved(22, "screen", "interview")])).toEqual([["screen", 1], ["screen", 2]]);
  });
  it("drops a stage whose start or end was never logged instead of guessing", () => {
    expect(days([moved(6, "interview", "final"), event(8, "application.withdrawn")])).toEqual([["final", 2]]);
  });
  it("ends the previous stage once when sending the offer also moved the candidate by hand", () => {
    expect(days([moved(4, "screen", "offer"), event(5, "offer.sent"), event(6, "application.hired", { from: "offer", to: "hired" })])).toEqual([["screen", 4], ["offer", 2]]);
  });
});

describe("tallies", () => {
  const hired = tallyOf(app({ status: "HIRED", source: "linkedin", offer: { status: "ACCEPTED", sentAt: at(5), respondedAt: at(8) }, interviewed: true, events: [event(5, "offer.sent"), event(8, "offer.accepted")] }), stages);
  const rejected = tallyOf(app({ status: "REJECTED", rejectionReason: "salary", submittedAt: at(1), events: [event(3, "application.rejected")] }), stages);

  it("adds deleted applications to live ones without losing or doubling any number", () => {
    const together = mergeTallies([hired, rejected]);
    expect(together).toMatchObject({ applications: 2, hired: 1, rejected: 1, interviewed: 1, offered: 1, reasons: { salary: 1 }, sources: { linkedin: { applications: 1, hired: 1 }, careers: { applications: 1, hired: 0 } } });
    expect(together.firstAppliedAt).toBe(at(0).toISOString());
    expect(together.lastHiredAt).toBe(at(8).toISOString());
    expect(averageDays(together.toHire)).toBe(8);
    expect(averageDays(together.stages.screen)).toBe(3.5);
    // تُحفظ JSON ثم تُجمع مع ما بقي
    expect(mergeTallies([JSON.parse(JSON.stringify(hired)), rejected])).toEqual(together);
  });
  it("counts an automatic knockout as a rejection but not as time in a stage", () => {
    const out = tallyOf(app({ status: "REJECTED", rejectionReason: "knockout" }), stages);
    expect(out.reasons).toEqual({ knockout: 1 });
    expect(out.stages).toEqual({});
  });
  it("counts someone who came back to a stage once, with all their time in it", () => {
    const back = tallyOf(app({ events: [event(1, "application.rejected"), event(20, "application.reopened"), moved(22, "screen", "interview")] }), stages);
    expect(back.stages.screen).toEqual({ n: 1, ms: 3 * DAY });
  });
  it("treats a source taken from the link as text, even the name of an object property", () => {
    for (const source of ["__proto__", "constructor"]) {
      const sum = mergeTallies([tallyOf(app({ source }), stages), tallyOf(app({ source }), stages)]);
      expect(Object.entries(sum.sources)).toEqual([[source, { applications: 2, hired: 0 }]]);
      expect(cleanSource(source)).toBeNull();
    }
    expect(({} as Record<string, unknown>).applications).toBeUndefined();
    expect(stored({})).toEqual([]);
  });
  it("stores numbers, stage ids and dates only", () => {
    expect(JSON.stringify(rejected)).not.toMatch(/profile|name|email/i);
  });
  it("names the slowest stage only when there is something to compare", () => {
    expect(slowestStage([{ id: "a", days: 2 }, { id: "b", days: null }])).toBeNull();
    expect(slowestStage([{ id: "a", days: 2 }, { id: "b", days: 5 }])).toBe("b");
    expect(slowestStage([{ id: "a", days: 0 }, { id: "b", days: 0 }])).toBeNull();
  });
});
