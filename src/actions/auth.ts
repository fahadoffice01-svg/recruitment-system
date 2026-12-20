"use server";

import { AuthError } from "next-auth";
import { signIn, signOut } from "@/auth";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { hashPassword } from "@/lib/password";
import { homePathFor } from "@/lib/roles";
import { loginSchema, registerSchema } from "@/lib/validation";
import { logActivity } from "@/lib/activity";
import { getPathname, redirect } from "@/i18n/navigation";
import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { headers } from "next/headers";
import { allowHit } from "@/lib/rate-limit";

export type FormState = { error?: string; redirectTo?: string } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

/** مسار داخلي آمن للعودة إليه بعد الدخول (يمنع التحويل إلى موقع خارجي) */
function safeNext(formData: FormData): string | null {
  const next = String(formData.get("next") ?? "");
  return /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) && next.length < 300 ? next : null;
}

async function signInAndRoute(
  email: string,
  password: string,
  locale: string,
  next: string | null = null,
) {
  try {
    await signIn("credentials", { email, password, redirect: false });
  } catch (error) {
    if (error instanceof AuthError) {
      const code =
        "code" in error && error.code === "too_many_attempts"
          ? "tooManyAttempts"
          : "invalidCredentials";
      return { error: code };
    }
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
  return signInAndRoute(parsed.data.email, parsed.data.password, locale, safeNext(formData));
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
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!allowHit(`register:${ip}`, 20, 60 * 60 * 1000)) return { error: "tooManyRegistrations" };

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
      candidateProfile: { create: { privacyConsentAt: new Date() } },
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

export async function logoutAction(formData: FormData) {
  const locale = localeFrom(formData);
  const user = await getCurrentUser();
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
