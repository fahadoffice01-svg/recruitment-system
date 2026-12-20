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

/** من يستطيع إنشاء الوظائف وتعديلها */
export const JOB_EDITORS = ["ADMIN", "HR_MANAGER", "RECRUITER"] as const satisfies readonly Role[];

/** من يستطيع اعتماد الوظائف ونشرها وإغلاقها وإدارة الأقسام */
export const JOB_APPROVERS = ["ADMIN", "HR_MANAGER"] as const satisfies readonly Role[];

export function canApproveJobs(role: Role): boolean {
  return (JOB_APPROVERS as readonly Role[]).includes(role);
}

export function canEditJobs(role: Role): boolean {
  return (JOB_EDITORS as readonly Role[]).includes(role);
}
