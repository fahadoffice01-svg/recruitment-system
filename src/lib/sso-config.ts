/**
 * إعداد الدخول الموحد (OpenID Connect) لفريق العمل، من متغيرات البيئة. يبقى متوقفًا ما لم تُضبط القيم الثلاث.
 * دوال خالصة بلا قاعدة بيانات، فتُختبر وحدها.
 */
export const SSO_PROVIDER = "sso";

/** أقصى عمر للجلسة منذ الدخول. Auth.js يجدد الملف مع الاستخدام، فيُفحص العمر من وقت الدخول نفسه */
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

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
export const emergencyEmail = (env: Env) => text(env.SSO_EMERGENCY_EMAIL) || text(env.ADMIN_EMAIL);

export const isEmergencyAccount = (user: { email: string; role: string }, env: Env) =>
  user.role === "ADMIN" && !!emergencyEmail(env) && emergencyEmail(env) === user.email.toLowerCase();

type SessionUser = { email: string; role: string; passwordChangedAt: Date | null; accounts: { providerAccountId: string; createdAt: Date }[] };

/** هل ما زالت الجلسة صالحة لحساب نشط؟ */
export function sessionValid(session: { loginAt: number; sso?: string }, user: SessionUser, env: Env, now = Date.now()): boolean {
  const { loginAt, sso } = session;
  if (now - loginAt > SESSION_MAX_AGE_SECONDS * 1000) return false;
  // تغيير كلمة المرور ينهي كل الجلسات السابقة
  if (user.passwordChangedAt && loginAt < user.passwordChangedAt.getTime()) return false;
  // إلزام الدخول الموحد ينهي جلسات كلمة المرور
  if (!sso) return passwordAllowed(user, env);
  // فك الربط ينهي جلسات الدخول الموحد، ولا تعود لو رُبط الحساب بالهوية نفسها لاحقًا
  return user.accounts.some((a) => a.providerAccountId === sso && loginAt >= a.createdAt.getTime());
}

/** عند إلزام الدخول الموحد لا يدخل الموظف بكلمة مرور. المتقدم لا يتأثر */
export const passwordAllowed = (user: { email: string; role: string }, env: Env) =>
  user.role === "CANDIDATE" || !ssoRequired(env) || isEmergencyAccount(user, env);

export const mfaRequired = (env: Env) => env.MFA_REQUIRED === "true";

/** موظف دخل بكلمة مرور ولم يفعّل التحقق بخطوتين مع إلزامه. من دخل بحساب الشركة تتولى جهة الهوية خطوته الثانية */
export const mfaPending = (user: { role: string; mfaEnabledAt: Date | null }, sso: string | undefined, env: Env) =>
  mfaRequired(env) && user.role !== "CANDIDATE" && !sso && !user.mfaEnabledAt;
