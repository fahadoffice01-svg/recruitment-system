"use server";

import { hasLocale } from "next-intl";
import { refresh } from "next/cache";
import { encode } from "uqr";
import { signOut } from "@/auth";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { logActivity } from "@/lib/activity";
import { requireAccount, type AccountUser } from "@/lib/dal";
import { db } from "@/lib/db";
import { MFA_OFF, enableMfa, notifySecurityChange, sealMfa, useSecondFactor as takeSecondFactor } from "@/lib/mfa";
import { hashPassword, verifyPassword } from "@/lib/password";
import { clearFailures, isLocked, recordFailure } from "@/lib/rate-limit";
import { dropResetTokens } from "@/lib/password-reset";
import { newRecoveryCodes, newTotpSecret, recoveryHash, totpUri } from "@/lib/totp";
import { passwordSchema } from "@/lib/validation";

export type SecurityState =
  | { error?: string; ok?: boolean; codes?: string[]; setup?: { secret: string; path: string; size: number } }
  | undefined;

const localeFrom = (formData: FormData) => {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
};

/** صاحب الحساب بكلمة مرور تعمل. من يدخل بحساب الشركة وحده لا كلمة مرور له هنا */
async function requireOwner(formData: FormData): Promise<AccountUser> {
  const locale = localeFrom(formData);
  const user = await requireAccount(locale);
  return user.hasPassword ? user : redirect({ href: "/account/security", locale });
}

/** كلمة المرور الحالية من جديد، فجلسة مفتوحة على جهاز متروك لا تكفي لتغيير أمان الحساب */
async function confirmPassword(userId: string, formData: FormData): Promise<string | null> {
  const key = `password:${userId}`;
  if (isLocked(key)) return "tooManyAttempts";
  recordFailure(key);
  const row = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  if (!row.passwordHash || !(await verifyPassword(row.passwordHash, String(formData.get("current") ?? "").slice(0, 128)))) return "wrongPassword";
  clearFailures(key);
  return null;
}

const FACTOR_ERRORS = { wrong: "mfaInvalid", locked: "tooManyAttempts" } as const;

export async function changePasswordAction(_prev: SecurityState, formData: FormData): Promise<SecurityState> {
  const user = await requireOwner(formData);
  const password = passwordSchema.safeParse(formData.get("password"));
  if (!password.success) return { error: "weakPassword" };
  if (formData.get("confirm") !== password.data) return { error: "passwordMismatch" };
  if (formData.get("current") === password.data) return { error: "samePassword" };
  const error = await confirmPassword(user.id, formData);
  if (error) return { error };
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password.data), passwordChangedAt: new Date() } });
  // رابط استعادة أُرسل قبل التغيير لا يعمل بعده
  await dropResetTokens(user.id);
  await logActivity({ actorId: user.id, action: "auth.password_changed", entityType: "User", entityId: user.id });
  await notifySecurityChange(user.id, "password");
  await signOut({ redirect: false });
  return redirect({ href: "/login?changed=1", locale: localeFrom(formData) });
}

/** سر جديد بانتظار التأكيد. لا يعمل حتى يُدخل رمز منه */
export async function startMfaAction(_prev: SecurityState, formData: FormData): Promise<SecurityState> {
  const user = await requireOwner(formData);
  if (!user.staff) return;
  const error = await confirmPassword(user.id, formData);
  if (error) return { error };
  const secret = newTotpSecret();
  const { count } = await db.user.updateMany({ where: { id: user.id, mfaEnabledAt: null }, data: { mfaSecret: sealMfa(secret) } });
  if (count !== 1) return { error: "mfaChanged" };
  const { data, size } = encode(totpUri(secret, process.env.COMPANY_NAME?.trim() || "Recruitment", user.email), { border: 4 });
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
  return { setup: { secret, path, size } };
}

export async function enableMfaAction(_prev: SecurityState, formData: FormData): Promise<SecurityState> {
  const user = await requireOwner(formData);
  if (!user.staff) return;
  const result = await enableMfa(user.id, String(formData.get("code") ?? ""));
  if (typeof result === "string") return { error: FACTOR_ERRORS[result] };
  await logActivity({ actorId: user.id, action: "auth.mfa_enabled", entityType: "User", entityId: user.id });
  await notifySecurityChange(user.id, "mfaOn");
  // الجلسة انتهت، لكن الصفحة تبقى حتى يحفظ الرموز. الخروج هنا يعيد رسمها فتضيع
  return { codes: result.codes };
}

/** رموز احتياطية جديدة، أو إيقاف التحقق بخطوتين. كلاهما بكلمة المرور ورمز. وعند إلزامه يكون الإيقاف نقلًا إلى هاتف جديد، فلا يصل إلى شيء حتى يفعّله */
export async function manageMfaAction(_prev: SecurityState, formData: FormData): Promise<SecurityState> {
  const user = await requireOwner(formData);
  const off = formData.get("intent") === "off";
  const error = await confirmPassword(user.id, formData);
  if (error) return { error };
  const factor = await takeSecondFactor(user.id, String(formData.get("code") ?? ""));
  if (factor === "wrong" || factor === "locked") return { error: FACTOR_ERRORS[factor] };
  const codes = newRecoveryCodes();
  const { count } = await db.user.updateMany({ where: { id: user.id, mfaEnabledAt: { not: null } }, data: off ? MFA_OFF : { mfaRecovery: codes.map(recoveryHash) } });
  if (count !== 1) return { error: "mfaChanged" };
  await logActivity({ actorId: user.id, action: off ? "auth.mfa_disabled" : "auth.mfa_codes_renewed", entityType: "User", entityId: user.id });
  await notifySecurityChange(user.id, off ? "mfaOff" : "mfaCodes");
  refresh();
  return off ? { ok: true } : { codes };
}
