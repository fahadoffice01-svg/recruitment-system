"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import type { Role } from "@/generated/prisma/enums";
import { hashPassword } from "@/lib/password";
import { createStaffSchema, updateRoleSchema } from "@/lib/validation";
import { STAFF_ROLES } from "@/lib/roles";
import { logActivity } from "@/lib/activity";
import { routing } from "@/i18n/routing";
import type { FormState } from "./auth";

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

// كل إجراء يتحقق من صلاحية المدير بنفسه، ولا يعتمد على إخفاء الأزرار في الواجهة
const requireAdmin = (formData: FormData) =>
  requireRole(localeFrom(formData), ["ADMIN"]);

/** نطاق الموظف من النموذج: فارغ للمجموعة كلها، وundefined إن لم تصلح القيمة */
async function scopeFor(role: Role, companyId: string): Promise<string | null | undefined> {
  if (!companyId) return null;
  if (role === "ADMIN") return undefined;
  return (await db.company.findFirst({ where: { id: companyId, archivedAt: null }, select: { id: true } }))?.id;
}

export async function createStaffAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState & { ok?: boolean }> {
  const admin = await requireAdmin(formData);
  const parsed = createStaffSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    role: formData.get("role"),
    companyId: formData.get("companyId") ?? undefined,
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return { error: field === "password" ? "weakPassword" : "invalidInput" };
  }
  const { name, email, password, role } = parsed.data;
  const companyId = await scopeFor(role, parsed.data.companyId);
  if (companyId === undefined) return { error: "invalidInput" };

  const exists = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (exists) return { error: "emailTaken" };

  const user = await db.user.create({
    data: { name, email, role, companyId, passwordHash: await hashPassword(password) },
  });
  await logActivity({
    actorId: admin.id,
    action: "user.created",
    entityType: "User",
    entityId: user.id,
    metadata: { role, companyId },
  });
  revalidatePath("/[locale]/dashboard/users", "page");
  return { ok: true };
}

export async function updateRoleAction(formData: FormData) {
  const admin = await requireAdmin(formData);
  const parsed = updateRoleSchema.safeParse({
    userId: formData.get("userId"),
    role: formData.get("role"),
  });
  // لا يغيّر المدير دوره بنفسه حتى لا يُغلق النظام بدون مدير
  if (!parsed.success || parsed.data.userId === admin.id) return;

  const target = await db.user.findUnique({
    where: { id: parsed.data.userId },
    select: { role: true, companyId: true },
  });
  if (!target || target.role === "CANDIDATE") return;

  await db.user.update({
    where: { id: parsed.data.userId },
    // مدير النظام نطاقه المجموعة دائمًا
    data: { role: parsed.data.role, ...(parsed.data.role === "ADMIN" && target.companyId ? { companyId: null, delegateId: null, delegateUntil: null } : {}) },
  });
  await logActivity({
    actorId: admin.id,
    action: "user.role_changed",
    entityType: "User",
    entityId: parsed.data.userId,
    metadata: { from: target.role, to: parsed.data.role },
  });
  revalidatePath("/[locale]/dashboard/users", "page");
}

export async function toggleActiveAction(formData: FormData) {
  const admin = await requireAdmin(formData);
  const userId = String(formData.get("userId") ?? "");
  if (!userId || userId === admin.id) return;

  const target = await db.user.findUnique({
    where: { id: userId },
    select: { isActive: true },
  });
  if (!target) return;

  await db.user.update({
    where: { id: userId },
    data: { isActive: !target.isActive },
  });
  await logActivity({
    actorId: admin.id,
    action: target.isActive ? "user.deactivated" : "user.activated",
    entityType: "User",
    entityId: userId,
  });
  revalidatePath("/[locale]/dashboard/users", "page");
}

/** المدير المباشر للموظف: يصله ما يتأخر الموظف في اعتماده */
export async function setManagerAction(
  _prev: { error?: "notFound"; email?: string } | undefined,
  formData: FormData,
): Promise<{ error?: "notFound"; email?: string } | undefined> {
  const admin = await requireAdmin(formData);
  const userId = String(formData.get("userId") ?? "");
  const email = String(formData.get("managerEmail") ?? "").trim().toLowerCase();
  const staff = { role: { in: [...STAFF_ROLES] } };
  const manager = email ? await db.user.findFirst({ where: { email, ...staff }, select: { id: true } }) : null;
  if (email && (!manager || manager.id === userId)) return { error: "notFound", email };
  const managerId = manager?.id ?? null;
  const saved = await db.user.updateMany({ where: { id: userId, ...staff }, data: { managerId } });
  if (saved.count !== 1) return;
  await logActivity({ actorId: admin.id, action: "user.manager_set", entityType: "User", entityId: userId, metadata: { managerId } });
  revalidatePath("/[locale]/dashboard/users", "page");
}

/** نقل موظف إلى شركة أو إلى المجموعة. الإنابة منه وإليه تتوقف لأنها كانت ضمن نطاقه السابق */
export async function setCompanyAction(formData: FormData) {
  const admin = await requireAdmin(formData);
  const userId = String(formData.get("userId") ?? "");
  const target = await db.user.findFirst({ where: { id: userId, role: { in: [...STAFF_ROLES] } }, select: { role: true, companyId: true } });
  if (!target) return;
  const companyId = await scopeFor(target.role, String(formData.get("companyId") ?? ""));
  if (companyId === undefined || companyId === target.companyId) return;
  const noDelegate = { delegateId: null, delegateUntil: null };
  const [moved] = await db.$transaction([
    // قد يصبح مدير نظام في اللحظة نفسها
    db.user.updateMany({ where: { id: userId, ...(companyId ? { role: { not: "ADMIN" } } : {}) }, data: { companyId, ...noDelegate } }),
    db.user.updateMany({ where: { delegateId: userId }, data: noDelegate }),
  ]);
  if (moved.count !== 1) return;
  await logActivity({ actorId: admin.id, action: "user.company_set", entityType: "User", entityId: userId, metadata: { from: target.companyId, to: companyId } });
  revalidatePath("/[locale]/dashboard", "layout");
}
