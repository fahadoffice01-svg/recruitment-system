"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireScoped } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { REJECTION_REASONS } from "@/lib/pipeline";
import { requestReviews } from "@/lib/manager-review";
import { hasUnknownVar } from "@/lib/message-rules";
import { messageBody, sendToCandidate, untouchedTemplate } from "@/lib/messages";
import { moveApplications } from "@/lib/move-applications";
import { rejectApplication } from "@/lib/reject";
import { routing } from "@/i18n/routing";

export type BulkState = { error?: string; done?: number; skipped?: number } | undefined;

const MAX = 50;

/** إجراء واحد على عدة طلبات: رفض أو نقل مرحلة أو إرسال إلى المدير المباشر أو رسالة أو وسم. يتخطى الطلبات غير النشطة ويعيد عددها */
export async function bulkAction(_prev: BulkState, formData: FormData): Promise<BulkState> {
  const raw = String(formData.get("locale") ?? "");
  const user = await requireScoped(hasLocale(routing.locales, raw) ? raw : routing.defaultLocale, ["candidates.manage"], formData);
  const ids = [...new Set(formData.getAll("ids").map(String))].filter(Boolean);
  if (ids.length === 0) return { error: "bulkEmpty" };
  if (ids.length > MAX) return { error: "bulkTooMany" };

  let done: number;
  switch (formData.get("operation")) {
    case "reject": {
      const reason = REJECTION_REASONS.find((r) => r === formData.get("reason"));
      if (!reason) return { error: "reasonRequired" };
      done = 0;
      for (const id of ids) if (await rejectApplication(user.id, id, reason)) done++;
      break;
    }
    case "move": {
      const stage = await db.pipelineStage.findUnique({ where: { id: String(formData.get("stageId") ?? "") } });
      // التعيين قرار فردي لكل مرشح، فلا يتم جماعيًا
      if (!stage || stage.kind === "HIRED") return { error: "invalidStage" };
      done = (await moveApplications(user.id, ids, stage)).length;
      break;
    }
    case "review": {
      done = await requestReviews(user, ids);
      break;
    }
    case "message": {
      const body = messageBody(formData);
      if (!body) return { error: "messageLength" };
      if (hasUnknownVar(body)) return { error: "messageVariable" };
      const template = await untouchedTemplate(user, formData, body);
      if (template === "changed") return { error: "messageTemplateChanged" };
      const text = template ?? body;
      done = 0;
      for (const id of ids) if (await sendToCandidate(user.id, id, text)) done++;
      break;
    }
    case "tag": {
      const name = String(formData.get("tag") ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      if (!name) return { error: "tagRequired" };
      const apps = await db.application.findMany({ where: { id: { in: ids }, tags: { none: { tag: { name } } } }, select: { id: true } });
      if (apps.length) {
        const tag = await db.tag.upsert({ where: { name }, update: {}, create: { name } });
        await db.tagOnApplication.createMany({ data: apps.map((a) => ({ applicationId: a.id, tagId: tag.id })), skipDuplicates: true });
        for (const a of apps) await logActivity({ actorId: user.id, action: "application.tagged", entityType: "Application", entityId: a.id, metadata: { tag: name } });
      }
      done = apps.length;
      break;
    }
    default:
      return { error: "bulkOperation" };
  }

  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
  return { done, skipped: ids.length - done };
}
