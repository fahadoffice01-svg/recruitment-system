import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { after } from "next/server";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { enqueueEmails } from "@/lib/queue";
import { clearFailures, isLocked, recordFailure } from "@/lib/rate-limit";
import { resolveSsoUser, ssoConfig } from "@/lib/sso";
import { identityKey, passwordAllowed, SESSION_MAX_AGE_SECONDS, SSO_PROVIDER, ssoRequired } from "@/lib/sso-config";
import { notifySecurityChange, useSecondFactor as takeSecondFactor } from "@/lib/mfa";
import { loginSchema } from "@/lib/validation";

class TooManyAttempts extends CredentialsSignin {
  code = "too_many_attempts";
}

class MfaRequired extends CredentialsSignin {
  code = "mfa_required";
}

class MfaInvalid extends CredentialsSignin {
  code = "mfa_invalid";
}

class SsoRequired extends CredentialsSignin {
  code = "sso_required";
}

// عنوان العودة من جهة الهوية يُبنى من عنوان النظام المعلن، لا من عنوان الحاوية الداخلي
if (ssoConfig && process.env.APP_URL) process.env.AUTH_URL ??= new URL(process.env.APP_URL).origin;

const logLogin = (userId: string, method: "password" | "sso" | "emergency", factor?: "totp" | "recovery") =>
  db.activityLog.create({ data: { actorId: userId, action: "auth.login", entityType: "User", entityId: userId, metadata: { method, ...(factor ? { factor } : {}) } } });

/** دخول حساب الطوارئ حدث نادر، فيصل إلى كل مدراء النظام */
async function alertEmergencyLogin(email: string) {
  const admins = await db.user.findMany({ where: { role: "ADMIN", isActive: true }, select: { id: true } });
  const time = new Date().toLocaleString("en-GB", { timeZone: process.env.APP_TIMEZONE || "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" });
  await enqueueEmails(admins.map((a) => ({ event: "auth.emergency_login", userId: a.id, vars: { email, time } })));
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  // جلسات JWT في كوكي مشفّر؛ الدور والحالة يُعاد التحقق منهما من قاعدة البيانات في كل طلب
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_SECONDS },
  trustHost: true,
  // بلا لغة: next-intl يضيف لغة الزائر
  pages: { signIn: "/login", error: "/login" },
  providers: [
    Credentials({
      credentials: { email: {}, password: {}, code: {} },
      async authorize(raw) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;
        // قبل قراءة المستخدم: دخول بدأ قبل تغيير كلمة المرور لا ينجو منه
        const loginAt = Date.now();

        if (isLocked(email)) throw new TooManyAttempts();

        const user = await db.user.findUnique({ where: { email } });
        const ok =
          !!user?.passwordHash &&
          user.isActive &&
          (await verifyPassword(user.passwordHash, password));

        if (!user || !ok) {
          recordFailure(email);
          return null;
        }

        clearFailures(email);
        // بعد صحة كلمة المرور فقط، حتى لا تكشف الرسالة من هو موظف
        if (!passwordAllowed(user, process.env)) throw new SsoRequired();
        let factor: "totp" | "recovery" | undefined;
        if (user.mfaEnabledAt && user.role !== "CANDIDATE") {
          const code = typeof raw.code === "string" ? raw.code.trim() : "";
          if (!code) throw new MfaRequired();
          const result = await takeSecondFactor(user.id, code);
          if (result === "locked") throw new TooManyAttempts();
          if (result === "wrong") throw new MfaInvalid();
          factor = result;
          if (factor === "recovery") after(() => notifySecurityChange(user.id, "mfaRecovery"));
        }
        // دخول بدأ قبل تفعيل الخطوة الثانية أو تغيير كلمة المرور بلحظة لا يكتمل بعدهما
        const same = { id: user.id, isActive: true, passwordHash: user.passwordHash, passwordChangedAt: user.passwordChangedAt, mfaEnabledAt: user.mfaEnabledAt };
        if (!(await db.user.count({ where: same }))) return null;
        const emergency = user.role !== "CANDIDATE" && ssoRequired(process.env);
        await logLogin(user.id, emergency ? "emergency" : "password", factor);
        if (emergency) after(() => alertEmergencyLogin(user.email));
        return { id: user.id, email: user.email, name: user.name, role: user.role, loginAt };
      },
    }),
    ...(ssoConfig
      ? [
          {
            id: SSO_PROVIDER,
            name: "SSO",
            type: "oidc" as const,
            ...ssoConfig,
            checks: ["pkce" as const, "state" as const, "nonce" as const],
            authorization: { params: { scope: "openid profile email" } },
            // لا تُحفظ رموز جهة الهوية ولا صورة الموظف
            profile: (claims: { iss: string; sub: string; email?: string }) => ({ id: identityKey(claims.iss, claims.sub), email: claims.email }),
          },
        ]
      : []),
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider !== SSO_PROVIDER) return true;
      const result = await resolveSsoUser(profile ?? {}, account.access_token);
      if ("error" in result) return `/login?error=${result.error}`;
      // Auth.js يمرر الكائن نفسه إلى jwt أدناه: نستبدل هوية جهة الدخول بحساب النظام
      // وقت الدخول بعد الربط، فالجلسة الأقدم من الربط مرفوضة
      Object.assign(user, result.user, { loginAt: Date.now() });
      await logLogin(result.user.id, "sso");
      return true;
    },
    jwt({ token, user, account }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.loginAt = user.loginAt;
        token.sso = account?.provider === SSO_PROVIDER ? account.providerAccountId : undefined;
      }
      return token;
    },
    session({ session, token }) {
      if (token.id) session.user.id = token.id;
      if (token.role) session.user.role = token.role;
      session.user.loginAt = token.loginAt ?? 0;
      session.user.sso = token.sso;
      return session;
    },
  },
});
