/**
 * مفاتيح واجهة الربط (API) وما تستطيعه.
 * كل نطاق يفتح بياناته وحدها، والبيانات الشخصية للمتقدمين في hires فقط ولمن عُيّن فقط.
 * staff.sync وحده يكتب: حسابات الموظفين من جهة الهوية، بلا أي بيانات توظيف.
 */
export const API_SCOPES = ["jobs.read", "applications.read", "hires.read", "hires.salary", "staff.sync"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** الراتب حقل داخل المعيّنين، فلا معنى له دونهم */
export function normalizeScopes(values: readonly string[]): ApiScope[] {
  const chosen = new Set(values);
  if (chosen.has("hires.salary")) chosen.add("hires.read");
  return API_SCOPES.filter((s) => chosen.has(s));
}

export const scopeKey = (scope: ApiScope) => scope.replace(".", "_") as "jobs_read" | "applications_read" | "hires_read" | "hires_salary" | "staff_sync";

export const KEY_DAYS = [30, 90, 180, 365] as const;
