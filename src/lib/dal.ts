import "server-only";
import { cache } from "react";
import { io } from "next/cache";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { redirect } from "@/i18n/navigation";
import type { Role } from "@/generated/prisma/enums";
import { passwordAllowed, SSO_PROVIDER } from "./sso-config";
import { allows, homePathFor, permissionsOf, type Access, type Permission } from "./roles";

export type CurrentUser = {
  id: string;
  name: string | null;
  email: string;
  role: Role;
  /** اسم الدور الذي أنشأته الشركة، إن كان دوره منها */
  customRole: { nameAr: string; nameEn: string } | null;
  permissions: readonly Permission[];
  /** شركة الموظف، وفارغ يعني المجموعة كلها. يُقيَّد بها من src/lib/scope.ts */
  companyId: string | null;
};

/**
 * طبقة الوصول للبيانات (DAL): المصدر الوحيد لمعرفة المستخدم الحالي.
 * تقرأ الجلسة ثم تتحقق من قاعدة البيانات، فالحساب المعطّل أو الدور المعدّل يسري فورًا.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  // Auth.js يولّد قيمًا عشوائية؛ نؤجل القراءة إلى وقت الطلب بدل التصيير المسبق
  await io();
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;

  const user = await db.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, customRole: { select: { nameAr: true, nameEn: true, permissions: true } }, companyId: true, isActive: true, passwordChangedAt: true, accounts: { where: { provider: SSO_PROVIDER }, select: { providerAccountId: true } } },
  });
  if (!user || !user.isActive) return null;
  // تغيير كلمة المرور ينهي كل الجلسات السابقة
  if (user.passwordChangedAt && (session.user.loginAt ?? 0) < user.passwordChangedAt.getTime()) return null;
  // فك الربط ينهي جلسات الدخول الموحد، وإلزام الدخول الموحد ينهي جلسات كلمة المرور
  const { sso } = session.user;
  if (sso ? !user.accounts.some((a) => a.providerAccountId === sso) : !passwordAllowed(user, process.env)) return null;

  return { id: user.id, name: user.name, email: user.email, role: user.role, customRole: user.customRole, permissions: permissionsOf(user), companyId: user.companyId };
});

/** يطلب دخولًا بأحد الأدوار أو الصلاحيات المسموحة، وإلا يحوّل المستخدم */
export async function requireRole(
  locale: string,
  access: Access,
): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) return redirect({ href: "/login", locale });
  if (!allows(user, access)) {
    return redirect({ href: homePathFor(user.role), locale });
  }
  return user;
}

/** المتقدم الحالي مع ملفه، ويُنشأ الملف إن لم يكن موجودًا */
export async function requireCandidate(locale: string) {
  const user = await requireRole(locale, ["CANDIDATE"]);
  const profile = await db.candidateProfile.upsert({
    where: { userId: user.id },
    update: {},
    create: { userId: user.id },
  });
  return { user, profile };
}
