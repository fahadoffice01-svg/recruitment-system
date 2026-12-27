/** مصدر المتقدم من الرابط (?source= أو ?utm_source=)، بحروف آمنة فقط */
export function cleanSource(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  // أسماء خصائص الكائنات في JavaScript، مثل __proto__، ليست مصادر
  return /^[a-z0-9_-]{1,30}$/.test(v) && !(v in Object.prototype) ? v : null;
}
