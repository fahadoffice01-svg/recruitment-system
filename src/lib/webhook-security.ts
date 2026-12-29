import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { BlockList, isIP } from "node:net";

// التوقيع والعناوين المسموحة: دوال خالصة تُختبر وحدها

/** التوقيع بمعيار Standard Webhooks، فتتحقق منه مكتباته الجاهزة في معظم اللغات */
export const newWebhookSecret = () => `whsec_${randomBytes(32).toString("base64")}`;

export function signWebhook(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

const sealKey = (authSecret: string, purpose: string) => {
  if (!authSecret) throw new Error("AUTH_SECRET is not set");
  return Buffer.from(hkdfSync("sha256", authSecret, "", `ats:${purpose}-secret:v1`, 32));
};

/** نسخة من قاعدة البيانات وحدها لا تكفي لتزوير توقيع */
export function sealSecret(secret: string, authSecret: string, purpose = "webhook"): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sealKey(authSecret, purpose), iv);
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

/** null إذا تغيّر AUTH_SECRET بعد الحفظ أو عُبث بالقيمة */
export function openSecret(sealed: string, authSecret: string, purpose = "webhook"): string | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", sealKey(authSecret, purpose), raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

const reserved = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) reserved.addSubnet(net, prefix, "ipv4");
// داخل 2000::/3 نفسه: نفقية أو توثيقية، وقد تحمل عنوان IPv4 داخليًا
for (const [net, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) reserved.addSubnet(net, prefix, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

/** عنوان على الإنترنت العام. ما عداه (الشبكة الداخلية والخادم نفسه وخدمات السحابة) مرفوض */
export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !reserved.check(address, "ipv4");
    case 6:
      return globalV6.check(address, "ipv6") && !reserved.check(address, "ipv6");
    default:
      return false;
  }
}

/** أنظمة داخلية يسمح بها من يشغّل الخادم في WEBHOOK_INTERNAL_ORIGINS، لا من شاشة النظام */
export function internalOrigins(value: string | undefined): Set<string> {
  return new Set((value ?? "").split(",").map((o) => o.trim()).filter(Boolean).flatMap((o) => (URL.canParse(o) ? [new URL(o).origin] : [])));
}

export type Target = { url: URL; internal: boolean };

/** https وعنوان عام، إلا ما سمح به مشغّل الخادم. بلا اسم مستخدم وكلمة مرور في الرابط */
export function parseTarget(value: string, internal: ReadonlySet<string>): Target | "invalid" | "blocked" {
  if (value.length > 500 || !URL.canParse(value)) return "invalid";
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash) return "invalid";
  if (internal.has(url.origin)) return { url, internal: true };
  if (url.protocol !== "https:") return "invalid";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return isIP(host) && !isPublicAddress(host) ? "blocked" : { url, internal: false };
}
