/**
 * إعداد الدخول الموحد (OpenID Connect) لفريق العمل، من متغيرات البيئة. يبقى متوقفًا ما لم تُضبط القيم الثلاث.
 * دوال خالصة بلا قاعدة بيانات، فتُختبر وحدها.
 */
export const SSO_PROVIDER = "sso";

type Env = Record<string, string | undefined>;

export type SsoConfig = { issuer: string; clientId: string; clientSecret: string };

export function readSsoConfig(env: Env): { config: SsoConfig | null; problem?: string } {
  const issuer = env.OIDC_ISSUER?.trim();
  const clientId = env.OIDC_CLIENT_ID?.trim();
  const clientSecret = env.OIDC_CLIENT_SECRET?.trim();
  if (!issuer && !clientId && !clientSecret) return { config: null };
  if (!issuer || !clientId || !clientSecret) return { config: null, problem: "OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET must all be set" };
  if (!URL.canParse(issuer)) return { config: null, problem: "OIDC_ISSUER is not a valid URL" };
  const url = new URL(issuer);
  // هوية الموظف تصل من هذا العنوان مباشرة، فلا يُقبل بلا تشفير إلا في نسخة تجريبية تعمل هي نفسها بلا تشفير
  if (url.protocol !== "https:" && !(url.protocol === "http:" && env.APP_URL?.startsWith("http://"))) {
    return { config: null, problem: "OIDC_ISSUER must use https" };
  }
  // عنوان Microsoft العام يقبل حسابات أي شركة. المطلوب عنوان شركة واحدة
  if (url.hostname === "login.microsoftonline.com" && /^\/(common|organizations|consumers)(\/|$)/.test(url.pathname)) {
    return { config: null, problem: "OIDC_ISSUER must name one tenant, not common, organizations or consumers" };
  }
  return { config: { issuer, clientId, clientSecret } };
}

/** معرّف الهوية الثابت: البريد يتغير وقد يُعاد استخدامه، أما المُصدر مع sub فلا */
export const identityKey = (issuer: string, subject: string) => `${issuer}|${subject}`;

type Claims = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const isTrue = (value: unknown) => value === true || value === 1 || value === "1" || value === "true";

/**
 * البريد الذي يصلح للربط الأول بحساب موجود، أو null إن لم تؤكده جهة الهوية.
 * trustEmail: تقر الشركة بأن بريد الموظف لا يعدّله إلا مسؤولها (مثل Entra ID الذي لا يرسل email_verified).
 */
export function linkableEmail(claims: Claims, trustEmail: boolean): string | null {
  const email = text(claims.email);
  if (trustEmail) {
    const value = email || text(claims.preferred_username);
    return value.includes("@") ? value : null;
  }
  if (!email.includes("@")) return null;
  // Google يؤكد بريد الحسابات الشخصية أيضًا، وقد أُنشئت ببريد شركة. حساب المؤسسة وحده يحمل hd
  if (claims.iss === "https://accounts.google.com") return isTrue(claims.email_verified) && text(claims.hd) ? email : null;
  return isTrue(claims.email_verified) || isTrue(claims.xms_edov) ? email : null;
}

export const trustsEmail = (env: Env) => env.OIDC_TRUST_EMAIL === "true";

export const ssoRequired = (env: Env) => env.SSO_REQUIRED === "true";

/** حساب الطوارئ: مدير نظام واحد يدخل بكلمة مرور إن تعطلت جهة الهوية */
export const isEmergencyAccount = (user: { email: string; role: string }, env: Env) =>
  user.role === "ADMIN" && !!env.SSO_EMERGENCY_EMAIL && text(env.SSO_EMERGENCY_EMAIL) === user.email.toLowerCase();

/** عند إلزام الدخول الموحد لا يدخل الموظف بكلمة مرور. المتقدم لا يتأثر */
export const passwordAllowed = (user: { email: string; role: string }, env: Env) =>
  user.role === "CANDIDATE" || !ssoRequired(env) || isEmergencyAccount(user, env);
