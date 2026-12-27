import { describe, expect, it, vi } from "vitest";
import { APPROVED_TERMS, isComplete, isPreapproved, requisitionState, termsOf } from "@/lib/job-terms";

vi.mock("@/lib/dal", () => ({}));
const { pickRecruiter } = await import("@/lib/requisitions");

const job = { titleAr: "محاسب", titleEn: "Accountant", companyId: "c", departmentId: "d", hiringManagerId: "m", employmentType: "FULL_TIME", salaryMin: null, salaryMax: 9000, openings: 2 };

describe("approved terms", () => {
  // تُحفظ في عمود Json، فتُقارن بعد القراءة منه
  const stored = { approvedTerms: JSON.parse(JSON.stringify(termsOf(job))) };
  it("lets an unchanged job skip a second approval", () => {
    expect(isPreapproved({ ...job, location: "Riyadh" } as typeof job, stored)).toBe(true);
  });
  it("needs approval again when any approved term changes, up or down", () => {
    for (const key of APPROVED_TERMS) expect(isPreapproved({ ...job, [key]: "other" }, stored), key).toBe(false);
    expect(isPreapproved({ ...job, salaryMax: 8000 }, stored)).toBe(false);
    expect(isPreapproved({ ...job, salaryMin: 0 }, stored)).toBe(false);
  });
  it("never treats a job without an approved request as approved", () => {
    expect(isPreapproved(job, null)).toBe(false);
    expect(isPreapproved(job, { approvedTerms: null })).toBe(false);
    expect(isPreapproved(job, { approvedTerms: {} })).toBe(false);
  });
});

it("knows a posting that still needs its text", () => {
  const text = { descriptionAr: "وصف", descriptionEn: "text", location: "جدة" };
  expect(isComplete(text)).toBe(true);
  for (const key of Object.keys(text)) expect(isComplete({ ...text, [key]: " " }), key).toBe(false);
});

it("names the state of a request before and after approval", () => {
  expect(requisitionState("REQUESTED", "PENDING")).toBe("PENDING_APPROVAL");
  expect(requisitionState("REQUESTED", "REJECTED")).toBe("REJECTED");
  expect(requisitionState("REQUESTED", "CANCELLED")).toBe("WITHDRAWN");
  expect(requisitionState("PUBLISHED", "APPROVED")).toBe("PUBLISHED");
});

describe("pickRecruiter", () => {
  const person = (id: string, open: number, role = "RECRUITER", permissions?: string[]) => ({ id, role, customRole: permissions ? { permissions } : null, _count: { recruitedJobs: open } });
  const pick = (staff: object[], last: string | null = null) => {
    const findFirst = vi.fn(async (query: { where: { recruiterId: { in: string[] } } }) => (last && query.where.recruiterId.in.includes(last) ? { recruiterId: last } : null));
    return pickRecruiter({ user: { findMany: async () => staff }, job: { findFirst } } as never, { companyId: "c", departmentId: "d" });
  };
  it("keeps a department with the recruiter who last handled it", async () => {
    expect(await pick([person("a", 9), person("b", 0)], "a")).toBe("a");
  });
  it("otherwise gives it to whoever has the fewest open jobs", async () => {
    expect(await pick([person("a", 3), person("b", 1), person("c", 1)], "left")).toBe("b");
  });
  it("leaves approvers out unless there is no one else", async () => {
    expect(await pick([person("boss", 0, "HR_MANAGER"), person("a", 5)])).toBe("a");
    expect(await pick([person("boss", 0, "HR_MANAGER")])).toBe("boss");
  });
  it("skips a role that edits jobs but cannot work on candidates", async () => {
    expect(await pick([person("editor", 0, "INTERVIEWER", ["jobs.edit"])])).toBeNull();
  });
});
