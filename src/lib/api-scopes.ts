/**
 * مفاتيح واجهة الربط (API) وما تستطيعه.
 * كل نطاق يفتح بياناته وحدها، والبيانات الشخصية في hires فقط ولمن عُيّن فقط.
 */
export const API_SCOPES = ["jobs.read", "applications.read", "hires.read", "hires.salary"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** الراتب حقل داخل المعيّنين، فلا معنى له دونهم */
export function normalizeScopes(values: readonly string[]): ApiScope[] {
  const chosen = new Set(values);
  if (chosen.has("hires.salary")) chosen.add("hires.read");
  return API_SCOPES.filter((s) => chosen.has(s));
}

export const scopeKey = (scope: ApiScope) => scope.replace(".", "_") as "jobs_read" | "applications_read" | "hires_read" | "hires_salary";

export const KEY_DAYS = [30, 90, 180, 365] as const;
