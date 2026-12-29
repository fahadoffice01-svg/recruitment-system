import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// رموز RFC 6238 كما تولّدها تطبيقات المصادقة: SHA-1 وستة أرقام كل 30 ثانية. دوال خالصة تُختبر وحدها

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
export const RECOVERY_CODES = 10;

function base32(bytes: Buffer): string {
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  return (bits.match(/.{5}/g) ?? []).map((chunk) => ALPHABET[parseInt(chunk, 2)]).join("");
}

function fromBase32(text: string): Buffer {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

export const newTotpSecret = () => base32(randomBytes(20));

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const totpStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

/** خطوة الرمز إن صح، مع فرق 30 ثانية في ساعة الجهاز. الخطوة تُحفظ فلا يُقبل الرمز مرتين */
export function matchTotp(secret: string, code: string, now = Date.now()): number | null {
  const step = totpStep(now);
  // الأحدث أولًا، فلا تُحجز خطوة أقدم من المستخدمة
  for (const s of [step + 1, step, step - 1]) {
    if (timingSafeEqual(Buffer.from(totpCode(secret, s)), Buffer.from(code))) return s;
  }
  return null;
}

export const totpUri = (secret: string, issuer: string, account: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;

/** 80 بت لكل رمز، فتكفي بصمته بلا ملح */
export const newRecoveryCodes = () => Array.from({ length: RECOVERY_CODES }, () => base32(randomBytes(10)).match(/.{4}/g)!.join("-"));
export const recoveryHash = (code: string) => createHash("sha256").update(code).digest("hex");

export type SecondFactor = { totp: string } | { recovery: string } | null;

/** ما كتبه الموظف: ستة أرقام ولو بأرقام عربية، أو رمز احتياطي بأي حالة أحرف وفواصل */
export function parseSecondFactor(input: string): SecondFactor {
  const text = input
    .slice(0, 60)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[\s-]/g, "")
    .toUpperCase();
  if (/^\d{6}$/.test(text)) return { totp: text };
  return /^[A-Z2-7]{16}$/.test(text) ? { recovery: text.match(/.{4}/g)!.join("-") } : null;
}
