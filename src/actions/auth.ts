"use server";

import { AuthError } from "next-auth";
import { signIn, signOut } from "@/auth";
import { db } from "@/lib/db";
import { getAccount } from "@/lib/dal";
import { hashPassword } from "@/lib/password";
import { homePathFor } from "@/lib/roles";
import { loginSchema, passwordSchema, registerSchema } from "@/lib/validation";
import { logActivity } from "@/lib/activity";
import { getPathname, redirect } from "@/i18n/navigation";
import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { headers } from "next/headers";
import { after } from "next/server";
import { shownNotice } from "@/lib/privacy";
import { allowHit, clearFailures } from "@/lib/rate-limit";
import { enqueueEmails } from "@/lib/queue";
import { consumeResetToken } from "@/lib/password-reset";
import { notifySecurityChange } from "@/lib/mfa";
import { ssoConfig } from "@/lib/sso";
import { isEmergencyAccount, passwordAllowed, SSO_PROVIDER } from "@/lib/sso-config";

export type FormState = { error?: string; redirectTo?: string; ok?: boolean; mfa?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

async function clientIp() {
  return (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

/** مسار داخلي آمن للعودة إليه بعد الدخول (يمنع التحويل إلى موقع خارجي) */
function safeNext(formData: FormData): string | null {
  const next = String(formData.get("next") ?? "");
  return /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) && next.length < 300 ? next : null;
}

const SIGN_IN_ERRORS: Record<string, FormState> = {
  too_many_attempts: { error: "tooManyAttempts" },
  sso_required: { error: "ssoRequired" },
  mfa_required: { mfa: true },
  mfa_invalid: { mfa: true, error: "mfaInvalid" },
};

async function signInAndRoute(
  email: string,
  password: string,
  locale: string,
  next: string | null = null,
  code = "",
): Promise<FormState> {
  try {
    await signIn("credentials", { email, password, code, redirect: false });
  } catch (error) {
    if (error instanceof AuthError) return ("code" in error && SIGN_IN_ERRORS[String(error.code)]) || { error: "invalidCredentials" };
    throw error;
  }
  const user = await db.user.findUniqueOrThrow({
    where: { email },
    select: { role: true },
  });
  // صفحة العودة للمتقدمين فقط، والموظفون يذهبون إلى لوحة التحكم
  const href = user.role === "CANDIDATE" && next ? next : homePathFor(user.role);
  // انتقال كامل في المتصفح بعد الدخول: الطلب التالي يحمل ملف تعريف الجلسة الجديد،
  // فلا تُعرض صفحة محمية بحالة الزائر المحفوظة سابقًا
  return { redirectTo: getPathname({ href, locale }) };
}

export async function loginAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = localeFrom(formData);
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: "invalidCredentials" };
  return signInAndRoute(parsed.data.email, parsed.data.password, locale, safeNext(formData), String(formData.get("code") ?? "").slice(0, 60));
}

/** دخول الموظف بحساب الشركة: ينتقل المتصفح إلى جهة الهوية ثم يعود إلى لوحة التحكم */
export async function ssoLoginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!ssoConfig) return { error: "ssoFailed" };
  const redirectTo = getPathname({ href: "/dashboard", locale: localeFrom(formData) });
  try {
    const url: string = await signIn(SSO_PROVIDER, { redirect: false, redirectTo });
    return { redirectTo: url };
  } catch (error) {
    console.error("[sso] could not start", error);
    return { error: "ssoFailed" };
  }
}

export async function registerAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = localeFrom(formData);
  const parsed = registerSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    consent: formData.get("consent"),
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === "consent") return { error: "consentRequired" };
    if (field === "password") return { error: "weakPassword" };
    return { error: "invalidInput" };
  }
  const { name, email, password } = parsed.data;

  // حد لإنشاء الحسابات من عنوان واحد، لمنع الإغراق الآلي
  const ip = await clientIp();
  if (!allowHit(`register:${ip}`, 20, 60 * 60 * 1000)) return { error: "tooManyRegistrations" };

  const noticeId = await shownNotice(formData);
  if (!noticeId) return { error: "consentRequired" };

  const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
  // رسالة عامة لا تكشف إن كان البريد مسجلًا
  if (existing) return { error: "registrationFailed" };

  const user = await db.user.create({
    data: {
      name,
      email,
      passwordHash: await hashPassword(password),
      role: "CANDIDATE",
      locale,
      candidateProfile: { create: { privacyConsentAt: new Date(), consents: { create: { noticeId, event: "REGISTERED" } } } },
    },
  });
  await logActivity({
    actorId: user.id,
    action: "auth.register",
    entityType: "User",
    entityId: user.id,
  });

  return signInAndRoute(email, password, locale, safeNext(formData));
}

/** طلب رابط إعادة تعيين كلمة المرور. الرد واحد دائمًا حتى لا يكشف إن كان البريد مسجلًا */
export async function requestPasswordResetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.shape.email.safeParse(formData.get("email"));
  if (!parsed.success) return { error: "invalidEmail" };
  const email = parsed.data;
  const hour = 60 * 60 * 1000;
  if (!allowHit(`reset-ip:${await clientIp()}`, 20, hour)) return { error: "tooManyResets" };
  // تجاوز حد البريد الواحد يُتجاهل بصمت
  if (!allowHit(`reset:${email}`, 3, hour)) return { ok: true };

  // بعد إرسال الرد، حتى لا يكشف زمن الاستجابة إن كان البريد مسجلًا
  after(async () => {
    const user = await db.user.findUnique({ where: { email }, select: { id: true, email: true, role: true, isActive: true, provisionedAt: true } });
    // من يلزمه الدخول الموحد لا تفيده كلمة مرور جديدة، ومن تدير جهة الهوية حسابه يدخل منها
    if (!user?.isActive || !passwordAllowed(user, process.env) || (user.provisionedAt && ssoConfig && !isEmergencyAccount(user, process.env))) return;
    await enqueueEmails([{ event: "auth.password_reset", userId: user.id, vars: { email: user.email } }]);
    await logActivity({ actorId: null, action: "auth.password_reset_requested", entityType: "User", entityId: user.id });
  });
  return { ok: true };
}

export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const password = passwordSchema.safeParse(formData.get("password"));
  if (!password.success) return { error: "weakPassword" };
  if (formData.get("confirm") !== password.data) return { error: "passwordMismatch" };
  if (!allowHit(`reset-use:${await clientIp()}`, 30, 60 * 60 * 1000)) return { error: "tooManyResets" };

  const user = await consumeResetToken(String(formData.get("token") ?? ""), await hashPassword(password.data));
  if (!user) return { error: "resetInvalid" };
  clearFailures(user.email);
  await logActivity({ actorId: user.id, action: "auth.password_reset", entityType: "User", entityId: user.id });
  await notifySecurityChange(user.id, "password");
  return { ok: true };
}

export async function logoutAction(formData: FormData) {
  const locale = localeFrom(formData);
  const user = await getAccount();
  if (user) {
    await logActivity({
      actorId: user.id,
      action: "auth.logout",
      entityType: "User",
      entityId: user.id,
    });
  }
  await signOut({ redirect: false });
  redirect({ href: "/", locale });
}
