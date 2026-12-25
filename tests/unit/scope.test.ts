import { readFileSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const count = vi.fn();
const table = { count: (args: unknown) => count(args) };
vi.mock("@/lib/db", () => ({ db: { job: table, application: table, interview: table, note: table, pipelineStage: table, automationRun: table } }));
vi.mock("@/lib/dal", () => ({ requireRole: vi.fn() }));
vi.mock("@/i18n/navigation", () => ({ redirect: vi.fn() }));

const { applicationScope, covers, jobScope, staffOf } = await import("@/lib/scope");
const { SCOPED_FIELDS, formInScope } = await import("@/lib/scope-guard");

const group = { companyId: null };
const branch = { companyId: "b" };
const form = (rows: [string, string][]) => {
  const data = new FormData();
  for (const [k, v] of rows) data.append(k, v);
  return data;
};

describe("scope filters", () => {
  it("leaves group staff unlimited and limits company staff", () => {
    expect(jobScope(group)).toEqual({});
    expect(applicationScope(group)).toEqual({});
    expect(jobScope(branch)).toEqual({ companyId: "b" });
    expect(applicationScope(branch)).toEqual({ job: { companyId: "b" } });
    expect(covers(group, "a")).toBe(true);
    expect(covers(branch, "a")).toBe(false);
  });
  it("offers group staff and the company's own staff, never another company's", () => {
    expect(staffOf("b")).toEqual({ OR: [{ companyId: null }, { companyId: "b" }] });
    expect(staffOf(null)).toEqual({ companyId: null });
  });
});

describe("formInScope", () => {
  beforeEach(() => count.mockReset());
  it("does not query for group staff or a form without records", async () => {
    expect(await formInScope(group, form([["applicationId", "x"]]))).toBe(true);
    expect(await formInScope(branch, form([["jobId", ""], ["rating", "3"]]))).toBe(true);
    expect(count).not.toHaveBeenCalled();
  });
  it("asks only about records of other companies, so a deleted one does not refuse the form", async () => {
    count.mockResolvedValue(0);
    expect(await formInScope(branch, form([["runIds", "gone"], ["runIds", "r1"]]))).toBe(true);
    expect(count).toHaveBeenCalledWith({ where: { id: { in: ["gone", "r1"] }, job: { companyId: { not: "b" } } } });
  });
  it("refuses the whole form when one of its records belongs to another company", async () => {
    count.mockResolvedValue(1);
    expect(await formInScope(branch, form([["ids", "a1"], ["ids", "other"]]))).toBe(false);
  });
  it("checks every kind of record, not only the first", async () => {
    count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    expect(await formInScope(branch, form([["applicationId", "a1"], ["interviewId", "other"]]))).toBe(false);
  });
});

// حراسة: ملف جديد ينسى النطاق يفشل هنا قبل أن يصل إلى المستخدمين
describe("every hiring-team entry point is scoped", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  const files = (dir: string, name: RegExp) => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => name.test(f)).map((f) => `${dir}/${f}`);
  const editorsOnly = /requireRole\((?:[^()]|\([^()]*\))*\bJOB_(?:EDITORS|APPROVERS)/;

  it("actions check the records in the form", () => {
    for (const file of files("src/actions", /\.ts$/)) expect(read(file), file).not.toMatch(editorsOnly);
  });
  it("record ids in those actions are known to requireScoped", () => {
    // يُتحقق منها مع سجلها نفسه داخل الإجراء
    const checkedInPlace = ["companyId", "departmentId", "hiringManagerId", "stageTemplateId", "requirementId", "tagId", "ruleId", "reviewId"];
    for (const file of files("src/actions", /\.ts$/)) {
      const code = read(file);
      if (!code.includes("requireScoped(")) continue;
      const ids = [...code.matchAll(/(?:formData\.get(?:All)?\(|str\(formData, )"(ids|\w+Ids?)"/g)].map((m) => m[1]).filter((id) => id !== "interviewerIds");
      for (const id of ids) expect([...SCOPED_FIELDS, ...checkedInPlace], `${file}: ${id}`).toContain(id);
    }
  });
  it("pages filter what they list", () => {
    const pages = files("src/app/[locale]/dashboard", /page\.tsx$/).filter((f) => editorsOnly.test(read(f)));
    expect(pages.length).toBeGreaterThan(5);
    for (const file of pages) expect(read(file), file).toMatch(/Scope\(user\)|companyOptions\(user|user\.companyId/);
  });
  it("downloads never rely on the role alone", () => {
    for (const file of files("src/app/api", /route\.ts$/)) expect(read(file), file).not.toContain("canEditJobs");
  });
});
