import type { ApprovalKind, ApproverType } from "@/generated/prisma/enums";

export const APPROVER_TYPES = ["HIRING_MANAGER", "HR_MANAGER", "USER"] as const satisfies readonly ApproverType[];
export const APPROVAL_KINDS = ["JOB", "OFFER"] as const satisfies readonly ApprovalKind[];
export const MAX_APPROVAL_STEPS = 6;

/** ما تُقارن به شروط السلاسل: بيانات الوظيفة، أو العرض مع وظيفته */
export type ApprovalFacts = { departmentId: string | null; salary: number | null; currency: string; openings: number | null };

type PolicyConditions = { priority: number; createdAt: Date; departmentId: string | null; minSalary: number | null; minOpenings: number | null };

/** عملة حدود الرواتب في السلاسل */
const POLICY_CURRENCY = "SAR";

function matches(policy: PolicyConditions, facts: ApprovalFacts) {
  if (policy.departmentId && policy.departmentId !== facts.departmentId) return false;
  // عرض بعملة أخرى لا يُقارن بحد بالريال، فيأخذ المسار الأشد بدل أن يفلت منه
  if (policy.minSalary != null && facts.currency === POLICY_CURRENCY && (facts.salary ?? 0) < policy.minSalary) return false;
  if (policy.minOpenings != null && (facts.openings ?? 0) < policy.minOpenings) return false;
  return true;
}

/** أول سلسلة تنطبق شروطها حسب الأولوية (الأصغر أولًا)، أو لا شيء فيبقى الاعتماد المعتاد من مدير التوظيف */
export function selectPolicy<T extends PolicyConditions>(policies: T[], facts: ApprovalFacts): T | null {
  return [...policies].sort((a, b) => a.priority - b.priority || a.createdAt.getTime() - b.createdAt.getTime()).find((p) => matches(p, facts)) ?? null;
}
