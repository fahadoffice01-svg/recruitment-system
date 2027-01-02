"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { logActivity } from "@/lib/activity";
import { requireRole } from "@/lib/dal";
import { db } from "@/lib/db";
import { mailReason, type MailReason } from "@/lib/mail-errors";
import { getTransporter, mailFrom } from "@/lib/mailer";
import { allowHit } from "@/lib/rate-limit";
import { markMail, resendUndelivered } from "@/lib/system";
import { routing } from "@/i18n/routing";

export type SystemState = { ok?: "tested" | "resent" | "dismissed"; count?: number; error?: "tooMany" | "none" | "queue"; reason?: MailReason } | undefined;

function localeOf(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const requireAdmin = (formData: FormData) => requireRole(localeOf(formData), ["ADMIN"]);

const refresh = () => revalidatePath("/[locale]/dashboard/system", "page");

/** رسالة تجربة إلى مدير النظام نفسه، مباشرة دون الطابور ليرى النتيجة فورًا */
export async function testMailAction(_prev: SystemState, formData: FormData): Promise<SystemState> {
  const admin = await requireAdmin(formData);
  if (!allowHit(`mail-test:${admin.id}`, 10, 3_600_000)) return { error: "tooMany" };
  const t = await getTranslations({ locale: localeOf(formData), namespace: "System" });
  try {
    await getTransporter().sendMail({ from: mailFrom(), to: admin.email, subject: t("testSubject"), text: t("testBody") });
  } catch (error) {
    console.error("[system] test mail", error);
    const reason = mailReason(error);
    await markMail(reason);
    refresh();
    return { reason };
  }
  await markMail(null);
  refresh();
  return { ok: "tested" };
}

/** زر do: إعادة إرسال (resend) أو تجاهل (dismiss)، للكل أو لرسالة واحدة بعد النقطتين. seen: أحدث ما رآه المدير، فلا يُتجاهل ما وصل بعده */
export async function undeliveredAction(_prev: SystemState, formData: FormData): Promise<SystemState> {
  const admin = await requireAdmin(formData);
  const [change, id] = String(formData.get("do") ?? "").split(":");
  const seen = new Date(String(formData.get("seen") ?? ""));
  if (!["resend", "dismiss"].includes(change) || Number.isNaN(seen.getTime())) return { error: "none" };
  const where = id ? { id } : { failedAt: { lte: seen } };
  const count = change === "resend" ? await resendUndelivered(where) : (await db.emailFailure.deleteMany({ where })).count;
  if (count === null) return { error: "queue" };
  refresh();
  if (!count) return { error: "none" };
  await logActivity({ actorId: admin.id, action: change === "resend" ? "email.resent" : "email.undelivered_dismissed", entityType: "System", entityId: "email", metadata: { count } });
  return { ok: change === "resend" ? "resent" : "dismissed", count };
}
