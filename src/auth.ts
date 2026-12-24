import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { clearFailures, isLocked, recordFailure } from "@/lib/rate-limit";
import { loginSchema } from "@/lib/validation";

class TooManyAttempts extends CredentialsSignin {
  code = "too_many_attempts";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  // جلسات JWT في كوكي مشفّر؛ الدور والحالة يُعاد التحقق منهما من قاعدة البيانات في كل طلب
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  trustHost: true,
  pages: { signIn: "/ar/login" },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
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
        await db.activityLog.create({
          data: {
            actorId: user.id,
            action: "auth.login",
            entityType: "User",
            entityId: user.id,
          },
        });
        return { id: user.id, email: user.email, name: user.name, role: user.role, loginAt };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.loginAt = user.loginAt;
      }
      return token;
    },
    session({ session, token }) {
      if (token.id) session.user.id = token.id;
      if (token.role) session.user.role = token.role;
      session.user.loginAt = token.loginAt ?? 0;
      return session;
    },
  },
});
