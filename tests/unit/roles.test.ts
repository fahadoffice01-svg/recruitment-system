import { describe, expect, it } from "vitest";
import { PERMISSIONS, allows, can, holdersOf, normalizePermissions, permissionsOf } from "@/lib/roles";
import { customRoleSchema, updateRoleSchema } from "@/lib/validation";

const member = (role: Parameters<typeof permissionsOf>[0]["role"], custom?: string[]) => {
  const customRole = custom ? { permissions: custom } : null;
  return { role, permissions: permissionsOf({ role, customRole }) };
};

describe("permissions", () => {
  it("keeps what each built-in role could do", () => {
    expect(member("ADMIN").permissions).toEqual(PERMISSIONS);
    expect(member("HR_MANAGER").permissions).toEqual(PERMISSIONS);
    expect(member("RECRUITER").permissions).toEqual(["jobs.edit", "candidates.manage", "offers.manage"]);
    expect(member("INTERVIEWER").permissions).toEqual([]);
    expect(member("CANDIDATE").permissions).toEqual([]);
  });

  it("a company role has its own permissions only, and unknown ones are ignored", () => {
    const user = member("INTERVIEWER", ["reports.view", "users.manage", "ADMIN"]);
    expect(user.permissions).toEqual(["reports.view"]);
    expect(allows(user, ["reports.view"])).toBe(true);
    expect(allows(user, ["ADMIN"])).toBe(false);
    expect(can(user, "candidates.manage")).toBe(false);
  });

  it("adds what a permission cannot work without, never an approval", () => {
    expect(normalizePermissions(["offers.manage"])).toEqual(["candidates.manage", "offers.manage"]);
    expect(normalizePermissions(["offers.approve"])).toEqual(["candidates.manage", "offers.approve"]);
    expect(normalizePermissions(["jobs.edit"])).toEqual(["jobs.edit"]);
  });

  it("looks for holders among built-in and company roles, without the system admin", () => {
    expect(holdersOf("offers.approve")).toEqual({ OR: [{ role: { in: ["HR_MANAGER"] } }, { customRole: { permissions: { has: "offers.approve" } } }] });
    expect(holdersOf("candidates.manage").OR[0]).toEqual({ role: { in: ["HR_MANAGER", "RECRUITER"] } });
  });
});

describe("role forms", () => {
  it("stores a company role next to the role that grants nothing", () => {
    expect(updateRoleSchema.parse({ userId: "u", role: "ADMIN" }).role).toEqual({ role: "ADMIN", customRoleId: null });
    expect(updateRoleSchema.parse({ userId: "u", role: "abc" }).role).toEqual({ role: "INTERVIEWER", customRoleId: "abc" });
    // CANDIDATE ليس دورًا للموظفين، فيُعامل معرّفًا لا وجود له
    expect(updateRoleSchema.parse({ userId: "u", role: "CANDIDATE" }).role.role).toBe("INTERVIEWER");
  });
  it("refuses a role without permissions", () => {
    const names = { nameAr: "منسق", nameEn: "Coordinator" };
    expect(customRoleSchema.safeParse({ ...names, permissions: ["nope"] }).success).toBe(false);
    expect(customRoleSchema.parse({ ...names, permissions: ["offers.approve"] }).permissions).toEqual(["candidates.manage", "offers.approve"]);
  });
});
