import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { defaultNotice } from "@/lib/privacy-text";
import { documentRetentionDays, retentionMonths } from "@/lib/requirements";

/** النسخة السارية. أول قراءة في نظام جديد تنشئ النسخة الأولى من النص المبدئي، فلا يُجمع بيان بلا إشعار */
export const currentNotice = cache(async () => {
  const latest = await db.privacyNotice.findFirst({ orderBy: { number: "desc" } });
  if (latest) return latest;
  return db.privacyNotice.upsert({ where: { number: 1 }, update: {}, create: { number: 1, ...defaultNotice({ months: retentionMonths(), days: documentRetentionDays() }) } });
});

/** النسخة التي عُرضت في النموذج. نسجل ما رآه المتقدم ولو نُشرت أحدث منها قبل الإرسال */
export async function shownNotice(formData: FormData): Promise<string | null> {
  const notice = await db.privacyNotice.findUnique({ where: { id: String(formData.get("noticeId") ?? "") }, select: { id: true } });
  return notice?.id ?? null;
}

/** النسخة السارية إن بقي على المتقدم تأكيد الاطلاع على تغيير جوهري، وإلا null */
export async function noticeToAcknowledge(profileId: string) {
  const current = await currentNotice();
  const material = await db.privacyNotice.findFirst({ where: { acknowledge: true }, orderBy: { number: "desc" }, select: { number: true } });
  if (!material) return null;
  const seen = await db.privacyConsent.findFirst({ where: { profileId, notice: { number: { gte: material.number } } }, select: { id: true } });
  return seen ? null : current;
}
