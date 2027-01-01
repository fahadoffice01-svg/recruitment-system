"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireSettings } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { isCustomizable, isEmailEvent } from "@/lib/email-templates";
import { MESSAGE_MAX, SUGGESTED_TEMPLATES, hasUnknownVar } from "@/lib/message-rules";
import { inTransaction } from "@/lib/transaction";
import { stageTemplateSchema } from "@/lib/validation";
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
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const event = String(formData.get("event") ?? "");
  if (!isEmailEvent(event) || !isCustomizable(event)) return { error: "invalidEvent" };
  const parsed = templateSchema.safeParse(Object.fromEntries(["subjectAr", "subjectEn", "bodyAr", "bodyEn"].map((k) => [k, formData.get(k) ?? ""])));
  if (!parsed.success) return { error: "templateInvalid" };
  if (companyId) await db.companyEmailTemplate.upsert({ where: { companyId_event: { companyId, event } }, update: parsed.data, create: { companyId, event, ...parsed.data } });
  else await db.emailTemplate.upsert({ where: { event }, update: parsed.data, create: { event, ...parsed.data } });
  await logActivity({ actorId: user.id, action: "email_template.updated", entityType: "EmailTemplate", entityId: event, metadata: { companyId } });
  revalidatePath("/[locale]/dashboard/settings", "layout");
  return { ok: true };
}

/** حذف التعديل: الشركة ترجع إلى قالب المجموعة، والمجموعة إلى القالب الأصلي */
export async function resetEmailTemplateAction(formData: FormData) {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const event = String(formData.get("event") ?? "");
  if (!isEmailEvent(event)) return;
  if (companyId) await db.companyEmailTemplate.deleteMany({ where: { companyId, event } });
  else await db.emailTemplate.deleteMany({ where: { event } });
  await logActivity({ actorId: user.id, action: "email_template.reset", entityType: "EmailTemplate", entityId: event, metadata: { companyId } });
  revalidatePath("/[locale]/dashboard/settings", "layout");
}

// ---------------- قوالب رسائل المرشحين ----------------

const MAX_MESSAGE_TEMPLATES = 50;
const messageText = z.string().transform((v) => v.replace(/\r\n/g, "\n").trim()).pipe(z.string().min(10).max(MESSAGE_MAX));
const messageTemplateSchema = z.object({ nameAr: z.string().trim().min(2).max(100), nameEn: z.string().trim().min(2).max(100), bodyAr: messageText, bodyEn: messageText });

/** إضافة قالب رسالة أو تعديله. ما أُرسل منه لا يتغير */
export async function saveMessageTemplateAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const parsed = messageTemplateSchema.safeParse(Object.fromEntries(["nameAr", "nameEn", "bodyAr", "bodyEn"].map((k) => [k, formData.get(k) ?? ""])));
  if (!parsed.success) return { error: "messageTemplateInvalid" };
  if (hasUnknownVar(parsed.data.bodyAr) || hasUnknownVar(parsed.data.bodyEn)) return { error: "messageVariable" };
  let id = String(formData.get("templateId") ?? "");
  if (id) {
    const seen = new Date(String(formData.get("version") ?? ""));
    if (Number.isNaN(seen.getTime())) return { error: "messageTemplateChanged" };
    const saved = await db.messageTemplate.updateMany({ where: { id, companyId, updatedAt: seen }, data: parsed.data });
    if (saved.count !== 1) return { error: "messageTemplateChanged" };
  } else {
    if ((await db.messageTemplate.count({ where: { companyId } })) >= MAX_MESSAGE_TEMPLATES) return { error: "messageTemplateLimit" };
    ({ id } = await db.messageTemplate.create({ data: { ...parsed.data, companyId }, select: { id: true } }));
  }
  await logActivity({ actorId: user.id, action: "message_template.saved", entityType: "MessageTemplate", entityId: id, metadata: { companyId } });
  revalidatePath("/[locale]/dashboard", "layout");
  return { ok: true };
}

export async function deleteMessageTemplateAction(formData: FormData) {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const id = String(formData.get("templateId") ?? "");
  const deleted = await db.messageTemplate.deleteMany({ where: { id, companyId } });
  if (deleted.count !== 1) return;
  await logActivity({ actorId: user.id, action: "message_template.deleted", entityType: "MessageTemplate", entityId: id, metadata: { companyId } });
  revalidatePath("/[locale]/dashboard", "layout");
}

/** القوالب المقترحة، لمجموعة أو شركة لم تضف قوالبها بعد. الضغط مرتين لا يكررها */
export async function addSuggestedMessagesAction(formData: FormData) {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const added = await inTransaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`message-templates:${companyId ?? ""}`}))::text`;
    if (await tx.messageTemplate.count({ where: { companyId } })) return false;
    for (const [i, row] of SUGGESTED_TEMPLATES.entries()) await tx.messageTemplate.create({ data: { ...row, companyId, createdAt: new Date(Date.now() + i) } });
    return true;
  });
  if (!added) return;
  await logActivity({ actorId: user.id, action: "message_template.suggested_added", entityType: "MessageTemplate", entityId: companyId ?? "group", metadata: { companyId } });
  revalidatePath("/[locale]/dashboard", "layout");
}

// ---------------- قوالب مراحل التوظيف ----------------

function parseStages(raw: FormDataEntryValue | null): unknown {
  try {
    return JSON.parse(String(raw ?? ""));
  } catch {
    return null;
  }
}

/** إنشاء قالب مراحل أو تعديله. الوظائف القائمة تحتفظ بنسختها من المراحل */
export async function saveStageTemplateAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const parsed = stageTemplateSchema.safeParse({
    nameAr: formData.get("nameAr"),
    nameEn: formData.get("nameEn"),
    stages: parseStages(formData.get("stages")),
  });
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "";
    return { error: ["stageOrder", "stageDuplicate", "requirementDuplicate"].includes(message) ? message : "stageTemplateInvalid" };
  }
  const { stages, ...names } = parsed.data;
  const rows = stages.map((s, order) => ({ ...s, order }));

  let id = String(formData.get("templateId") ?? "");
  if (id) {
    const seen = new Date(String(formData.get("version") ?? ""));
    if (Number.isNaN(seen.getTime())) return { error: "stageTemplateChanged" };
    const saved = await inTransaction(async (tx) => {
      const claimed = await tx.stageTemplate.updateMany({ where: { id, companyId, updatedAt: seen }, data: names });
      if (claimed.count !== 1) return false;
      await tx.stageTemplateStage.deleteMany({ where: { templateId: id } });
      await tx.stageTemplateStage.createMany({ data: rows.map((r) => ({ ...r, templateId: id })) });
      return true;
    });
    if (!saved) return { error: "stageTemplateChanged" };
  } else {
    ({ id } = await db.stageTemplate.create({ data: { ...names, companyId, stages: { create: rows } }, select: { id: true } }));
  }
  await logActivity({ actorId: user.id, action: "stage_template.saved", entityType: "StageTemplate", entityId: id });
  revalidatePath("/[locale]/dashboard", "layout");
  return { ok: true };
}

/** القالب الذي يُختار تلقائيًا للوظائف الجديدة. للشركة: من قوالبها أو قوالب المجموعة، وبلا قالب ترث اختيار المجموعة */
export async function setDefaultStageTemplateAction(formData: FormData) {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const id = String(formData.get("templateId") ?? "");
  const done = await inTransaction(async (tx) => {
    if (companyId) {
      if (id && !(await tx.stageTemplate.count({ where: { id, OR: [{ companyId: null }, { companyId }] } }))) return false;
      await tx.company.update({ where: { id: companyId }, data: { stageTemplateId: id || null } });
      return true;
    }
    // قفل كل القوالب يبقي قالبًا افتراضيًا واحدًا عند تغييرين في اللحظة نفسها
    const all = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "StageTemplate" WHERE "companyId" IS NULL ORDER BY "id" FOR UPDATE`;
    if (!all.some((r) => r.id === id)) return false;
    // SQL مباشر حتى لا يتغير updatedAt، فلا يتعارض مع زميل يعدّل محتوى القالب
    await tx.$executeRaw`UPDATE "StageTemplate" SET "isDefault" = ("id" = ${id}) WHERE "companyId" IS NULL`;
    return true;
  });
  if (!done) return;
  await logActivity({ actorId: user.id, action: "stage_template.default_set", entityType: companyId ? "Company" : "StageTemplate", entityId: companyId ?? id, metadata: { templateId: id || null } });
  revalidatePath("/[locale]/dashboard", "layout");
}

/** حذف قالب ليس افتراضيًا للمجموعة ولا لشركة، دون أثر على الوظائف التي أُنشئت منه */
export async function deleteStageTemplateAction(formData: FormData) {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const id = String(formData.get("templateId") ?? "");
  const deleted = await db.stageTemplate.deleteMany({ where: { id, companyId, isDefault: false, defaultFor: { none: {} } } });
  if (deleted.count !== 1) return;
  await logActivity({ actorId: user.id, action: "stage_template.deleted", entityType: "StageTemplate", entityId: id });
  revalidatePath("/[locale]/dashboard", "layout");
}
