"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { isCustomizable, isEmailEvent } from "@/lib/email-templates";
import { JOB_APPROVERS } from "@/lib/roles";
import { routing } from "@/i18n/routing";

export type SettingsState = { error?: string; ok?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const templateSchema = z.object({
  subjectAr: z.string().trim().min(3).max(200),
  subjectEn: z.string().trim().min(3).max(200),
  bodyAr: z.string().trim().min(10).max(5000),
  bodyEn: z.string().trim().min(10).max(5000),
});

/** حفظ تعديل قالب بريد: لمدير التوظيف ومدير النظام */
export async function saveEmailTemplateAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const user = await requireRole(localeFrom(formData), JOB_APPROVERS);
  const event = String(formData.get("event") ?? "");
  if (!isEmailEvent(event) || !isCustomizable(event)) return { error: "invalidEvent" };
  const parsed = templateSchema.safeParse(Object.fromEntries(["subjectAr", "subjectEn", "bodyAr", "bodyEn"].map((k) => [k, formData.get(k) ?? ""])));
  if (!parsed.success) return { error: "templateInvalid" };
  await db.emailTemplate.upsert({ where: { event }, update: parsed.data, create: { event, ...parsed.data } });
  await logActivity({ actorId: user.id, action: "email_template.updated", entityType: "EmailTemplate", entityId: event });
  revalidatePath("/[locale]/dashboard/settings", "layout");
  return { ok: true };
}

/** الرجوع إلى القالب الافتراضي */
export async function resetEmailTemplateAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), JOB_APPROVERS);
  const event = String(formData.get("event") ?? "");
  if (!isEmailEvent(event)) return;
  await db.emailTemplate.deleteMany({ where: { event } });
  await logActivity({ actorId: user.id, action: "email_template.reset", entityType: "EmailTemplate", entityId: event });
  revalidatePath("/[locale]/dashboard/settings", "layout");
}
