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

/**
 * الصلاحيات التي يُبنى منها الدور المخصص. المستخدمون والشركات والأدوار وسلاسل الاعتماد لمدير النظام وحده، فلا تدخل هنا.
 * وكل موظف، مهما كان دوره، يقيّم مقابلاته ويبت فيما أُسند إليه.
 */
export const PERMISSIONS = ["jobs.edit", "jobs.approve", "candidates.view", "candidates.manage", "candidates.export", "offers.manage", "offers.approve", "settings.manage", "reports.view"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** مفتاح الترجمة، لأن النقطة فيها تعني مستوى أعمق */
export const permissionKey = <P extends Permission>(p: P) => p.replace(".", "_") as P extends `${infer A}.${infer B}` ? `${A}_${B}` : never;

/** صلاحية لا تُستخدم دون أخرى: العمل على المرشحين وتصديرهم يستلزمان رؤيتهم، والعرض يُجهّز ويُعتمد من صفحة المرشح */
const REQUIRES: Partial<Record<Permission, Permission>> = { "candidates.manage": "candidates.view", "candidates.export": "candidates.view", "offers.manage": "candidates.manage", "offers.approve": "candidates.manage" };

/** يستبعد ما ليس في القائمة، ويضيف ما تتطلبه الصلاحيات المختارة */
export function normalizePermissions(values: readonly string[]): Permission[] {
  const all = new Set<Permission>();
  for (const chosen of PERMISSIONS) {
    if (values.includes(chosen)) for (let p: Permission | undefined = chosen; p; p = REQUIRES[p]) all.add(p);
  }
  return PERMISSIONS.filter((p) => all.has(p));
}

export const ROLE_PERMISSIONS: Record<(typeof STAFF_ROLES)[number], readonly Permission[]> = {
  ADMIN: PERMISSIONS,
  HR_MANAGER: PERMISSIONS,
  RECRUITER: ["jobs.edit", "candidates.view", "candidates.manage", "offers.manage"],
  INTERVIEWER: [],
};

/** ما يُسمح به لأي ممن له أحد هذه الأدوار أو الصلاحيات */
export type Access = readonly (Role | Permission)[];

/** من يعمل على الوظائف، فتصله أخبارها ويرى كل طلبات الاحتياج */
export const JOB_WORKERS = ["jobs.edit", "jobs.approve", "candidates.manage"] as const satisfies Access;
/** من يفتح قائمة الوظائف وتفاصيلها */
export const JOB_VIEWERS = [...JOB_WORKERS, "candidates.view"] as const satisfies Access;
/** من يرى راتب العرض وشروطه */
export const OFFER_VIEWERS = ["offers.manage", "offers.approve"] as const satisfies Access;

type Member = { role: Role; customRole?: { permissions: readonly string[] } | null };

export function permissionsOf({ role, customRole }: Member): readonly Permission[] {
  if (customRole) return normalizePermissions(customRole.permissions);
  return isStaff(role) ? ROLE_PERMISSIONS[role as (typeof STAFF_ROLES)[number]] : [];
}

type Allowed = { role: Role; permissions: readonly Permission[] };

export const allows = (user: Allowed, access: Access) => access.some((a) => a === user.role || (user.permissions as readonly string[]).includes(a));
export const can = (user: Allowed, permission: Permission) => user.permissions.includes(permission);

/** شرط الاستعلام عمن له صلاحية بنصها كما حُفظت، عدا مدراء النظام: تصلهم الأمور حين لا يوجد غيرهم */
export function holdersOf(permission: Permission) {
  const roles = STAFF_ROLES.filter((r) => r !== "ADMIN" && ROLE_PERMISSIONS[r].includes(permission));
  return { OR: [{ role: { in: roles } }, { customRole: { permissions: { has: permission } } }] };
}
