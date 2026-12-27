"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { releaseJobs } from "@/lib/requisitions";
import { customRoleSchema } from "@/lib/validation";
import { routing } from "@/i18n/routing";

export type RoleState = { error?: "invalid" | "roleChanged" | "inUse"; ok?: boolean } | undefined;

function requireAdmin(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return requireRole(hasLocale(routing.locales, value) ? value : routing.defaultLocale, ["ADMIN"]);
}

/** إنشاء دور أو تعديله. التعديل يسري فورًا على من لهم الدور، لأن الصلاحيات تُقرأ مع كل طلب */
export async function saveRoleAction(_prev: RoleState, formData: FormData): Promise<RoleState> {
  const admin = await requireAdmin(formData);
  const parsed = customRoleSchema.safeParse({ nameAr: formData.get("nameAr"), nameEn: formData.get("nameEn"), permissions: formData.getAll("permissions").map(String) });
  if (!parsed.success) return { error: "invalid" };
  let id = String(formData.get("roleId") ?? "");
  const isNew = !id;
  if (isNew) id = (await db.customRole.create({ data: parsed.data, select: { id: true } })).id;
  else {
    const version = new Date(String(formData.get("version") ?? ""));
    if (Number.isNaN(version.getTime())) return { error: "roleChanged" };
    const { count } = await db.customRole.updateMany({ where: { id, updatedAt: version }, data: parsed.data });
    if (count !== 1) return { error: "roleChanged" };
    await releaseJobs({ customRoleId: id });
  }
  await logActivity({ actorId: admin.id, action: isNew ? "role.created" : "role.updated", entityType: "CustomRole", entityId: id, metadata: parsed.data });
  revalidatePath("/[locale]/dashboard", "layout");
  return { ok: true };
}

/** حذف دور لا يحمله أحد */
export async function deleteRoleAction(_prev: RoleState, formData: FormData): Promise<RoleState> {
  const admin = await requireAdmin(formData);
  const id = String(formData.get("roleId") ?? "");
  try {
    const { count } = await db.customRole.deleteMany({ where: { id, users: { none: {} } } });
    if (count !== 1) return { error: "inUse" };
  } catch (error) {
    // أُسند إلى موظف في اللحظة نفسها، فمنعت قاعدة البيانات حذفه
    if ((error as { code?: string }).code === "P2003") return { error: "inUse" };
    throw error;
  }
  await logActivity({ actorId: admin.id, action: "role.deleted", entityType: "CustomRole", entityId: id });
  revalidatePath("/[locale]/dashboard", "layout");
  return { ok: true };
}
