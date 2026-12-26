import "server-only";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import type { Role } from "@/generated/prisma/enums";
import { emergencyEmail, identityKey, linkableEmail, readSsoConfig, SSO_PROVIDER, ssoRequired, trustsEmail } from "./sso-config";

const { config, problem } = readSsoConfig(process.env);
if (problem) console.error(`[sso] disabled: ${problem}`);

if (ssoRequired(process.env)) {
  if (!config) console.error("[sso] SSO_REQUIRED is on but sign-in is not configured: only the emergency administrator can sign in");
  if (!emergencyEmail(process.env)) console.error("[sso] SSO_REQUIRED is on without SSO_EMERGENCY_EMAIL or ADMIN_EMAIL: nobody can sign in if the identity provider is down");
}

export const ssoConfig = config;

/** بعض جهات الهوية ترسل البريد في userinfo فقط لا في الرمز. تُقبل الإجابة إن كانت للشخص نفسه */
async function fetchUserInfo(subject: unknown, accessToken: string): Promise<Record<string, unknown>> {
  const get = async (url: string, headers: HeadersInit = {}) => {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}`);
    return response.json();
  };
  try {
    const { userinfo_endpoint } = await get(`${config!.issuer.replace(/\/$/, "")}/.well-known/openid-configuration`);
    const info = await get(userinfo_endpoint, { authorization: `Bearer ${accessToken}` });
    return info.sub === subject ? info : {};
  } catch (error) {
    console.error("[sso] userinfo failed", error);
    return {};
  }
}

type Refusal = "ssoNoAccount" | "ssoUnverified" | "ssoConflict";
type SsoUser = { id: string; email: string; name: string | null; role: Role };

const userFields = { id: true, email: true, name: true, role: true, isActive: true } as const;
const usable = (user: SsoUser & { isActive: boolean }) => user.isActive && user.role !== "CANDIDATE";

/**
 * يحوّل هوية مؤكدة من جهة الهوية إلى حساب موظف موجود. الحساب يضيفه مدير النظام أولًا:
 * النظام لا ينشئ حسابًا ولا يمنح صلاحية من هنا، ولا يربط حساب متقدم أبدًا.
 */
export async function resolveSsoUser(claims: Record<string, unknown>, accessToken?: string): Promise<{ user: SsoUser } | { error: Refusal }> {
  const issuer = String(claims.iss);
  const key = identityKey(issuer, String(claims.sub));
  const findLinked = () =>
    db.account.findUnique({ where: { provider_providerAccountId: { provider: SSO_PROVIDER, providerAccountId: key } }, select: { user: { select: userFields } } });

  const linked = await findLinked();
  if (linked) return usable(linked.user) ? { user: linked.user } : { error: "ssoNoAccount" };

  const info = claims.email || !accessToken ? {} : await fetchUserInfo(claims.sub, accessToken);
  // ما في الرمز الموقّع يسبق دائمًا
  const email = linkableEmail({ ...info, ...claims }, trustsEmail(process.env));
  if (!email) return { error: "ssoUnverified" };
  const user = await db.user.findUnique({ where: { email }, select: { ...userFields, accounts: { where: { provider: SSO_PROVIDER }, select: { providerAccountId: true } } } });
  if (!user || !usable(user)) return { error: "ssoNoAccount" };
  const previous = user.accounts[0]?.providerAccountId;
  // البريد نفسه بهوية أخرى: غالبًا موظف جديد أخذ بريد من غادر، فلا يرث حسابه. مدير النظام يفك الربط إن كان الشخص نفسه
  if (previous?.startsWith(identityKey(issuer, ""))) {
    await logActivity({ actorId: null, action: "auth.sso_refused", entityType: "User", entityId: user.id, metadata: { reason: "conflict" } });
    return { error: "ssoConflict" };
  }

  try {
    await db.$transaction([
      // ربط بجهة هوية سابقة استبدلتها الشركة
      ...(previous ? [db.account.deleteMany({ where: { provider: SSO_PROVIDER, providerAccountId: previous } })] : []),
      db.account.create({ data: { provider: SSO_PROVIDER, type: "oidc", providerAccountId: key, userId: user.id, createdAt: new Date() } }),
      db.activityLog.create({ data: { actorId: user.id, action: "auth.sso_linked", entityType: "User", entityId: user.id } }),
    ]);
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    // دخولان متزامنان: الربط تم في الآخر، ويصح إن كان للهوية نفسها
    const now = await findLinked();
    return now?.user.id === user.id && usable(now.user) ? { user: now.user } : { error: "ssoConflict" };
  }
  return { user };
}
