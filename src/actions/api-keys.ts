"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { newApiKey } from "@/lib/api-keys";
import { ssoConfig } from "@/lib/sso";
import { apiKeySchema } from "@/lib/validation";
import { routing } from "@/i18n/routing";

export type ApiKeyState = { error?: "invalid" | "companyGone" | "needsSso"; key?: string } | undefined;

function requireAdmin(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return requireRole(hasLocale(routing.locales, value) ? value : routing.defaultLocale, ["ADMIN"]);
}

/** إنشاء مفتاح. يعود المفتاح نفسه مرة واحدة هنا، وتُحفظ بصمته فقط */
export async function createApiKeyAction(_prev: ApiKeyState, formData: FormData): Promise<ApiKeyState> {
  const admin = await requireAdmin(formData);
  const parsed = apiKeySchema.safeParse({ name: formData.get("name"), scopes: formData.getAll("scopes").map(String), days: formData.get("days"), companyId: formData.get("companyId") ?? undefined });
  if (!parsed.success) return { error: "invalid" };
  const { name, scopes, days } = parsed.data;
  const companyId = parsed.data.companyId || null;
  // الموظف المُزامَن بلا كلمة مرور، فلا يدخل إلا بحساب الشركة
  if (scopes.includes("staff.sync") && !ssoConfig) return { error: "needsSso" };
  // شركة أُرشفت بعد فتح الصفحة: مفتاح للمجموعة بدلها يفتح أكثر مما قُصد
  if (companyId && !(await db.company.count({ where: { id: companyId, archivedAt: null } }))) return { error: "companyGone" };

  const { key, prefix, hash } = newApiKey();
  const expiresAt = new Date(Date.now() + days * 24 * 3600 * 1000);
  const { id } = await db.apiKey.create({ data: { name, prefix, hash, scopes, companyId, expiresAt, createdById: admin.id }, select: { id: true } });
  await logActivity({ actorId: admin.id, action: "api_key.created", entityType: "ApiKey", entityId: id, metadata: { name, scopes, companyId, expiresAt: expiresAt.toISOString() } });
  revalidatePath("/[locale]/dashboard/integrations", "page");
  return { key };
}

/** إيقاف مفتاح نهائيًا، ويسري مع أول طلب بعده */
export async function revokeApiKeyAction(formData: FormData) {
  const admin = await requireAdmin(formData);
  const id = String(formData.get("keyId") ?? "");
  const { count } = await db.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count) await logActivity({ actorId: admin.id, action: "api_key.revoked", entityType: "ApiKey", entityId: id });
  revalidatePath("/[locale]/dashboard/integrations", "page");
}
