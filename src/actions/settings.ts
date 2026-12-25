"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireGroup } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { isCustomizable, isEmailEvent } from "@/lib/email-templates";
import { JOB_APPROVERS } from "@/lib/roles";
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
  const user = await requireGroup(localeFrom(formData), JOB_APPROVERS);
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
  const user = await requireGroup(localeFrom(formData), JOB_APPROVERS);
  const event = String(formData.get("event") ?? "");
  if (!isEmailEvent(event)) return;
  await db.emailTemplate.deleteMany({ where: { event } });
  await logActivity({ actorId: user.id, action: "email_template.reset", entityType: "EmailTemplate", entityId: event });
  revalidatePath("/[locale]/dashboard/settings", "layout");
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
  const user = await requireGroup(localeFrom(formData), JOB_APPROVERS);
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
      const claimed = await tx.stageTemplate.updateMany({ where: { id, updatedAt: seen }, data: names });
      if (claimed.count !== 1) return false;
      await tx.stageTemplateStage.deleteMany({ where: { templateId: id } });
      await tx.stageTemplateStage.createMany({ data: rows.map((r) => ({ ...r, templateId: id })) });
      return true;
    });
    if (!saved) return { error: "stageTemplateChanged" };
  } else {
    ({ id } = await db.stageTemplate.create({ data: { ...names, stages: { create: rows } }, select: { id: true } }));
  }
  await logActivity({ actorId: user.id, action: "stage_template.saved", entityType: "StageTemplate", entityId: id });
  revalidatePath("/[locale]/dashboard", "layout");
  return { ok: true };
}

/** القالب الذي يُختار تلقائيًا للوظائف الجديدة */
export async function setDefaultStageTemplateAction(formData: FormData) {
  const user = await requireGroup(localeFrom(formData), JOB_APPROVERS);
  const id = String(formData.get("templateId") ?? "");
  const done = await inTransaction(async (tx) => {
    // قفل كل القوالب يبقي قالبًا افتراضيًا واحدًا عند تغييرين في اللحظة نفسها
    const all = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "StageTemplate" ORDER BY "id" FOR UPDATE`;
    if (!all.some((r) => r.id === id)) return false;
    // SQL مباشر حتى لا يتغير updatedAt، فلا يتعارض مع زميل يعدّل محتوى القالب
    await tx.$executeRaw`UPDATE "StageTemplate" SET "isDefault" = ("id" = ${id})`;
    return true;
  });
  if (!done) return;
  await logActivity({ actorId: user.id, action: "stage_template.default_set", entityType: "StageTemplate", entityId: id });
  revalidatePath("/[locale]/dashboard", "layout");
}

/** حذف قالب غير افتراضي، دون أثر على الوظائف التي أُنشئت منه */
export async function deleteStageTemplateAction(formData: FormData) {
  const user = await requireGroup(localeFrom(formData), JOB_APPROVERS);
  const id = String(formData.get("templateId") ?? "");
  const deleted = await db.stageTemplate.deleteMany({ where: { id, isDefault: false } });
  if (deleted.count !== 1) return;
  await logActivity({ actorId: user.id, action: "stage_template.deleted", entityType: "StageTemplate", entityId: id });
  revalidatePath("/[locale]/dashboard", "layout");
}
