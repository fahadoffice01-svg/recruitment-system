import type { ApprovalKind, ApproverType } from "@/generated/prisma/enums";

export const APPROVER_TYPES = ["HIRING_MANAGER", "HR_MANAGER", "USER"] as const satisfies readonly ApproverType[];
export const APPROVAL_KINDS = ["JOB", "OFFER"] as const satisfies readonly ApprovalKind[];
export const MAX_APPROVAL_STEPS = 6;

/** ما تُقارن به شروط السلاسل: بيانات الوظيفة، أو العرض مع وظيفته */
export type ApprovalFacts = { companyId: string; departmentId: string | null; salary: number | null; currency: string; openings: number | null; aboveRange: boolean };

type PolicyConditions = { priority: number; createdAt: Date; companyId: string | null; departmentId: string | null; minSalary: number | null; minOpenings: number | null; aboveRange: boolean };

/** عملة حدود الرواتب في السلاسل */
const POLICY_CURRENCY = "SAR";

/** هل يتجاوز راتب العرض أعلى نطاق الوظيفة. عرض بعملة أخرى لا يُقارن، فيُعامل كمتجاوز. ووظيفة بلا حد أعلى لا تُتجاوز */
export function isAboveRange(range: { salaryMax: number | null; salaryCurrency: string | null }, salary: number, currency: string): boolean {
  return range.salaryMax !== null && (currency !== (range.salaryCurrency ?? POLICY_CURRENCY) || salary > range.salaryMax);
}

function matches(policy: PolicyConditions, facts: ApprovalFacts) {
  if (policy.aboveRange && !facts.aboveRange) return false;
  if (policy.companyId && policy.companyId !== facts.companyId) return false;
  if (policy.departmentId && policy.departmentId !== facts.departmentId) return false;
  // عرض بعملة أخرى لا يُقارن بحد بالريال، فيأخذ المسار الأشد بدل أن يفلت منه
  if (policy.minSalary != null && facts.currency === POLICY_CURRENCY && (facts.salary ?? 0) < policy.minSalary) return false;
  if (policy.minOpenings != null && (facts.openings ?? 0) < policy.minOpenings) return false;
  return true;
}

/** القسم ثم الشركة ثم المجموعة */
const breadth = (p: PolicyConditions) => (p.departmentId ? 0 : p.companyId ? 1 : 2);

/** أول سلسلة تنطبق شروطها: سلاسل تجاوز النطاق، ثم الأكثر تحديدًا، ثم حسب الأولوية (الأصغر أولًا)، أو لا شيء فيبقى الاعتماد المعتاد من مدير التوظيف */
export function selectPolicy<T extends PolicyConditions>(policies: T[], facts: ApprovalFacts): T | null {
  return [...policies].sort((a, b) => Number(b.aboveRange) - Number(a.aboveRange) || breadth(a) - breadth(b) || a.priority - b.priority || a.createdAt.getTime() - b.createdAt.getTime()).find((p) => matches(p, facts)) ?? null;
}
