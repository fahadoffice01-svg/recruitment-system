import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";

const TTL_MS = 60 * 60 * 1000;
const PREFIX = "password-reset:";

// يُحفظ في قاعدة البيانات بصمة الرمز فقط، فتسرّبها لا يكفي لتغيير كلمة المرور
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

/** رمز جديد صالح لساعة واحدة، ويلغي أي رمز سابق للمستخدم نفسه */
export async function createResetToken(userId: string, now = new Date()): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const identifier = PREFIX + userId;
  await db.$transaction([
    db.verificationToken.deleteMany({ where: { OR: [{ identifier }, { identifier: { startsWith: PREFIX }, expires: { lt: now } }] } }),
    db.verificationToken.create({ data: { identifier, token: digest(token), expires: new Date(now.getTime() + TTL_MS) } }),
  ]);
  return token;
}

/** يستهلك الرمز مرة واحدة ويحفظ كلمة المرور الجديدة، أو يعيد null إن كان الرمز غير صالح */
export async function consumeResetToken(token: string, passwordHash: string, now = new Date()) {
  if (!/^[\w-]{43}$/.test(token)) return null;
  return db.$transaction(async (tx) => {
    const row = await tx.verificationToken.findFirst({
      where: { token: digest(token), identifier: { startsWith: PREFIX }, expires: { gt: now } },
    });
    if (!row) return null;
    // الحذف هو نقطة الحسم: طلبان متزامنان بالرمز نفسه ينجح أحدهما فقط
    const claimed = await tx.verificationToken.deleteMany({ where: { identifier: row.identifier, token: row.token } });
    if (claimed.count !== 1) return null;
    const id = row.identifier.slice(PREFIX.length);
    const updated = await tx.user.updateMany({ where: { id, isActive: true }, data: { passwordHash, passwordChangedAt: now } });
    if (updated.count !== 1) return null;
    return tx.user.findUniqueOrThrow({ where: { id }, select: { id: true, email: true } });
  });
}

/** يلغي رابطًا أُرسل ولم يُستخدم */
export const dropResetTokens = (userId: string, tx: Pick<typeof db, "verificationToken"> = db) => tx.verificationToken.deleteMany({ where: { identifier: PREFIX + userId } });
