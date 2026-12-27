"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireCandidate, requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { shownNotice } from "@/lib/privacy";
import { privacyNoticeSchema } from "@/lib/validation";
import { routing } from "@/i18n/routing";

export type NoticeState = { error?: "invalid" | "stale" | "unchanged"; ok?: boolean; version?: string } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").replace(/\r\n/g, "\n");

/** نشر نسخة جديدة من إشعار الخصوصية. النسخ السابقة لا تُعدّل ولا تُحذف */
export async function publishNoticeAction(prev: NoticeState, formData: FormData): Promise<NoticeState> {
  const admin = await requireRole(localeFrom(formData), ["ADMIN"]);
  const parsed = privacyNoticeSchema.safeParse({ bodyAr: text(formData, "bodyAr"), bodyEn: text(formData, "bodyEn"), contact: formData.get("contact"), acknowledge: formData.get("acknowledge") === "on" });
  // آخر ما نشره هذا النموذج، يبقى معه بعد أي خطأ لاحق
  const version = prev?.version;
  if (!parsed.success) return { error: "invalid", version };
  const latest = await db.privacyNotice.findFirst({ orderBy: { number: "desc" } });
  // نشر مدير آخر نسخة بعد فتح الصفحة
  if (!latest || latest.id !== formData.get("version")) return { error: "stale", version };
  const { bodyAr, bodyEn, contact } = parsed.data;
  // تفعيل طلب الاطلاع وحده تغيير، لمن نسيه عند النشر. والنص المبدئي يُنشر كما هو بعد مراجعته، فيُسجل من راجعه
  if (latest.number > 1 && latest.bodyAr === bodyAr && latest.bodyEn === bodyEn && latest.contact === contact && (latest.acknowledge || !parsed.data.acknowledge)) return { error: "unchanged", version };
  // الرقم فريد، فنشران في اللحظة نفسها ينجح أحدهما
  const [notice] = await db.privacyNotice.createManyAndReturn({ data: [{ number: latest.number + 1, ...parsed.data, publishedById: admin.id }], skipDuplicates: true, select: { id: true, number: true } });
  if (!notice) return { error: "stale", version };
  await logActivity({ actorId: admin.id, action: "privacy_notice.published", entityType: "PrivacyNotice", entityId: notice.id, metadata: { number: notice.number, acknowledge: parsed.data.acknowledge } });
  revalidatePath("/[locale]", "layout");
  return { ok: true, version: notice.id };
}

/** المتقدم اطلع على النسخة المعروضة. يُضاف سجل ولا يُمس ما قبله */
export async function acknowledgeNoticeAction(formData: FormData) {
  const { profile } = await requireCandidate(localeFrom(formData));
  const noticeId = await shownNotice(formData);
  if (noticeId && !(await db.privacyConsent.count({ where: { profileId: profile.id, noticeId } }))) {
    await db.privacyConsent.create({ data: { profileId: profile.id, noticeId, event: "ACKNOWLEDGED" } });
  }
  revalidatePath("/[locale]/account", "layout");
}
