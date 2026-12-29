import "server-only";
import { cache } from "react";
import { io } from "next/cache";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { redirect } from "@/i18n/navigation";
import type { Role } from "@/generated/prisma/enums";
import { mfaPending, passwordAllowed, sessionValid, SSO_PROVIDER } from "./sso-config";
import { allows, homePathFor, isStaff, permissionsOf, type Access, type Permission } from "./roles";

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

/** صاحب الجلسة في صفحة أمان الحساب، ولو لزمه التحقق بخطوتين ولم يفعّله بعد */
export type AccountUser = CurrentUser & { staff: boolean; hasPassword: boolean; mfa: { enabled: boolean; codesLeft: number }; mfaPending: boolean };

/** الجلسة الصالحة لحساب نشط. لا يُستخدم للوصول إلى بيانات التوظيف: ذلك من getCurrentUser */
export const getAccount = cache(async (): Promise<AccountUser | null> => {
  // Auth.js يولّد قيمًا عشوائية؛ نؤجل القراءة إلى وقت الطلب بدل التصيير المسبق
  await io();
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;

  const user = await db.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, customRole: { select: { nameAr: true, nameEn: true, permissions: true } }, companyId: true, isActive: true, passwordHash: true, passwordChangedAt: true, mfaEnabledAt: true, mfaRecovery: true, accounts: { where: { provider: SSO_PROVIDER }, select: { providerAccountId: true, createdAt: true } } },
  });
  if (!user || !user.isActive) return null;
  const { sso } = session.user;
  if (!sessionValid({ loginAt: session.user.loginAt ?? 0, sso }, user, process.env)) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    customRole: user.customRole,
    permissions: permissionsOf(user),
    companyId: user.companyId,
    staff: isStaff(user.role),
    hasPassword: !!user.passwordHash && passwordAllowed(user, process.env),
    mfa: { enabled: !!user.mfaEnabledAt, codesLeft: user.mfaRecovery.length },
    mfaPending: mfaPending(user, sso, process.env),
  };
});

/**
 * طبقة الوصول للبيانات (DAL): المصدر الوحيد لمعرفة المستخدم الحالي.
 * تقرأ الجلسة ثم تتحقق من قاعدة البيانات، فالحساب المعطّل أو الدور المعدّل يسري فورًا.
 * من لزمه التحقق بخطوتين ولم يفعّله ليس مستخدمًا حاليًا هنا، فلا تصله صفحة ولا إجراء ولا ملف.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const user = await getAccount();
  return user && !user.mfaPending ? user : null;
});

/** أي حساب داخل، لصفحة أمان الحساب وإجراءاتها */
export async function requireAccount(locale: string): Promise<AccountUser> {
  return (await getAccount()) ?? redirect({ href: "/login", locale });
}

/** يطلب دخولًا بأحد الأدوار أو الصلاحيات المسموحة، وإلا يحوّل المستخدم */
export async function requireRole(
  locale: string,
  access: Access,
): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) return redirect({ href: (await getAccount())?.mfaPending ? "/account/security" : "/login", locale });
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
