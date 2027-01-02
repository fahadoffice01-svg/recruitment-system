/** سبب تعذر الإرسال كما يُعرض لمدير النظام. نص خادم البريد لا يُحفظ لأنه قد يحمل عناوين */
export const MAIL_REASONS = ["connection", "auth", "recipient", "rejected", "other"] as const;
export type MailReason = (typeof MAIL_REASONS)[number];

type MailError = { code?: string; responseCode?: number; command?: string };

const CONNECTION = ["ECONNECTION", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ESOCKET", "EDNS", "ENOTFOUND", "EAI_AGAIN", "ETLS", "EPROTOCOL"];

export function mailReason(error: unknown): MailReason {
  const { code = "", responseCode, command = "" } = (error ?? {}) as MailError;
  if (code === "EAUTH" || code === "ENOAUTH" || code === "EOAUTH2") return "auth";
  if (CONNECTION.includes(code)) return "connection";
  if (code === "EENVELOPE" && command.startsWith("RCPT")) return "recipient";
  return responseCode ? "rejected" : "other";
}

/** رفض نهائي لهذا العنوان (5xx)، فلا تفيد إعادة المحاولة. والرفض المؤقت (4xx) يُعاد */
export const isPermanent = (error: unknown) => mailReason(error) === "recipient" && ((error as MailError).responseCode ?? 0) >= 500;

/** الخادم نفسه لا يعمل أو يرفض المرسل، لا رسالة بعينها */
export function isOutage(error: unknown) {
  const { code, command = "" } = (error ?? {}) as MailError;
  return ["connection", "auth"].includes(mailReason(error)) || (code === "EENVELOPE" && command.startsWith("MAIL"));
}
