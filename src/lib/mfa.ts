import "server-only";
import { logActivity } from "@/lib/activity";
import { db } from "@/lib/db";
import { enqueueEmails } from "@/lib/queue";
import { clearFailures, isLocked, recordFailure } from "@/lib/rate-limit";
import { matchTotp, newRecoveryCodes, parseSecondFactor, recoveryHash } from "@/lib/totp";
import { openSecret, sealSecret } from "@/lib/webhook-security";
import type { Prisma } from "@/generated/prisma/client";

const PURPOSE = "mfa";
export const sealMfa = (secret: string) => sealSecret(secret, process.env.AUTH_SECRET ?? "", PURPOSE);
export const openMfa = (sealed: string | null) => (sealed ? openSecret(sealed, process.env.AUTH_SECRET ?? "", PURPOSE) : null);

/** إيقاف التحقق بخطوتين ومحو سره ورموزه */
export const MFA_OFF = { mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null, mfaRecovery: [] } satisfies Prisma.UserUpdateManyMutationInput;

const lockKey = (userId: string) => `mfa:${userId}`;

export type FactorResult = "totp" | "recovery" | "wrong" | "locked";

/** يتحقق من الخطوة الثانية ويستهلكها: كل رمز مرة واحدة ولو وصل طلبان معًا. خمس محاولات خاطئة تقفلها 15 دقيقة */
export async function useSecondFactor(userId: string, input: string): Promise<FactorResult> {
  const key = lockKey(userId);
  if (isLocked(key)) return "locked";
  // يُحسب قبل الفحص، فلا تتجاوز طلبات متزامنة الحد
  recordFailure(key);
  const factor = parseSecondFactor(input);
  let ok = false;
  if (factor && "totp" in factor) {
    const user = await db.user.findFirst({ where: { id: userId, mfaEnabledAt: { not: null } }, select: { mfaSecret: true } });
    const secret = openMfa(user?.mfaSecret ?? null);
    const step = secret ? matchTotp(secret, factor.totp) : null;
    ok = step !== null && (await db.user.updateMany({ where: { id: userId, mfaSecret: user!.mfaSecret, mfaEnabledAt: { not: null }, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] }, data: { mfaLastStep: step } })).count === 1;
  } else if (factor) {
    const hash = recoveryHash(factor.recovery);
    ok = (await db.$executeRaw`UPDATE "User" SET "mfaRecovery" = array_remove("mfaRecovery", ${hash}) WHERE "id" = ${userId} AND "mfaEnabledAt" IS NOT NULL AND ${hash} = ANY("mfaRecovery")`) === 1;
  }
  if (!ok) {
    // كلمة المرور صحيحة والرمز خاطئ خمس مرات: قد تكون كلمة المرور مسروقة. مرة واحدة لكل قفل
    if (isLocked(key)) {
      await logActivity({ actorId: null, action: "auth.mfa_locked", entityType: "User", entityId: userId });
      await notifySecurityChange(userId, "mfaLocked");
    }
    return "wrong";
  }
  clearFailures(key);
  return "totp" in factor! ? "totp" : "recovery";
}

/** تأكيد التطبيق أول مرة: الرمز من السر الذي لم يُفعّل بعد. رموز احتياطية جديدة، وتنتهي الجلسات السابقة كلها */
export async function enableMfa(userId: string, input: string): Promise<{ codes: string[] } | "wrong" | "locked"> {
  const key = lockKey(userId);
  if (isLocked(key)) return "locked";
  recordFailure(key);
  const factor = parseSecondFactor(input);
  const user = await db.user.findFirst({ where: { id: userId, mfaEnabledAt: null }, select: { mfaSecret: true } });
  const secret = openMfa(user?.mfaSecret ?? null);
  const step = secret && factor && "totp" in factor ? matchTotp(secret, factor.totp) : null;
  if (step === null) return "wrong";
  const codes = newRecoveryCodes();
  const now = new Date();
  // السر نفسه الذي تأكد رمزه، لا سر أحدث من صفحة أخرى
  const { count } = await db.user.updateMany({
    where: { id: userId, mfaEnabledAt: null, mfaSecret: user!.mfaSecret },
    data: { mfaEnabledAt: now, mfaLastStep: step, mfaRecovery: codes.map(recoveryHash), passwordChangedAt: now },
  });
  if (count !== 1) return "wrong";
  clearFailures(key);
  return { codes };
}

const CHANGES = {
  mfaOn: { ar: "فُعّل التحقق بخطوتين", en: "Two-step sign-in was turned on" },
  mfaOff: { ar: "أُوقف التحقق بخطوتين", en: "Two-step sign-in was turned off" },
  mfaReset: { ar: "أعاد مدير النظام ضبط التحقق بخطوتين", en: "An administrator reset two-step sign-in" },
  mfaCodes: { ar: "أُنشئت رموز احتياطية جديدة وأُلغيت السابقة", en: "New recovery codes were created and the old ones no longer work" },
  mfaLocked: { ar: "أُدخلت كلمة المرور الصحيحة ثم رموز تحقق خاطئة خمس مرات", en: "The correct password was entered, followed by five wrong verification codes" },
  mfaRecovery: { ar: "استُخدم رمز احتياطي لتسجيل الدخول", en: "A recovery code was used to sign in" },
  password: { ar: "تغيّرت كلمة المرور", en: "The password was changed" },
} as const;

/** إخبار صاحب الحساب بما تغيّر في أمانه، فيعرف إن لم يكن هو */
export async function notifySecurityChange(userId: string, change: keyof typeof CHANGES) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { name: true, email: true, locale: true } });
  if (!user) return;
  const ar = user.locale === "ar";
  const time = new Date().toLocaleString(ar ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { timeZone: process.env.APP_TIMEZONE || "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" });
  await enqueueEmails([{ event: "auth.security_changed", userId, vars: { name: user.name ?? user.email, change: CHANGES[change][user.locale], time } }]);
}
