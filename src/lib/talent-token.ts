import { createHmac, timingSafeEqual } from "node:crypto";

/** رمز رابط المغادرة في رسائل بنك المواهب. لا يتيح إلا إنهاء الموافقة، فلا يحتاج مدة ولا دخولًا */
export function leaveToken(profileId: string, authSecret: string): string {
  if (!authSecret) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", authSecret).update(`ats:talent-leave:v1:${profileId}`).digest("base64url");
}

export function isLeaveToken(profileId: string, token: string, authSecret: string): boolean {
  const [expected, given] = [leaveToken(profileId, authSecret), token].map((v) => Buffer.from(v));
  return expected.length === given.length && timingSafeEqual(expected, given);
}
