import type { Role } from "@/generated/prisma/enums";

export const STAFF_ROLES = [
  "ADMIN",
  "HR_MANAGER",
  "RECRUITER",
  "INTERVIEWER",
] as const satisfies readonly Role[];

export const ALL_ROLES = [...STAFF_ROLES, "CANDIDATE"] as const satisfies readonly Role[];

export function isStaff(role: Role): boolean {
  return (STAFF_ROLES as readonly Role[]).includes(role);
}

/** الصفحة الرئيسية لكل مستخدم بعد الدخول */
export function homePathFor(role: Role): "/dashboard" | "/account" {
  return isStaff(role) ? "/dashboard" : "/account";
}
