import type { Role } from "@/generated/prisma/enums";
import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface User {
    role?: Role;
    loginAt?: number;
  }
  interface Session {
    user: { id: string; role: Role; loginAt?: number; sso?: string; name?: string | null; email?: string | null };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    /** معرّف هوية الدخول الموحد، وفارغ لمن دخل بكلمة مرور */
    sso?: string;
    id?: string;
    role?: Role;
    loginAt?: number;
  }
}
