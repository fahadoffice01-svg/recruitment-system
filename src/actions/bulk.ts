"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { REJECTION_REASONS } from "@/lib/pipeline";
import { markReviewHandled, requestReviews } from "@/lib/manager-review";
import { rejectApplication } from "@/lib/reject";
import { JOB_EDITORS } from "@/lib/roles";
import { routing } from "@/i18n/routing";

export type BulkState = { error?: string; done?: number; skipped?: number } | undefined;

const MAX = 50;

/** إجراء واحد على عدة طلبات: رفض أو نقل مرحلة أو إرسال إلى المدير المباشر أو وسم. يتخطى الطلبات غير النشطة ويعيد عددها */
export async function bulkAction(_prev: BulkState, formData: FormData): Promise<BulkState> {
  const raw = String(formData.get("locale") ?? "");
  const user = await requireRole(hasLocale(routing.locales, raw) ? raw : routing.defaultLocale, JOB_EDITORS);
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
      done = 0;
      for (const id of ids) {
        const app = await db.application.findUnique({ where: { id }, select: { stageId: true } });
        const moved = await db.application.updateMany({
          where: { id, jobId: stage.jobId, status: "ACTIVE", OR: [{ stageId: null }, { stageId: { not: stage.id } }] },
          data: { stageId: stage.id, stageEnteredAt: new Date() },
        });
        if (moved.count !== 1) continue;
        await markReviewHandled(id);
        await logActivity({ actorId: user.id, action: "application.stage_changed", entityType: "Application", entityId: id, metadata: { from: app?.stageId ?? null, to: stage.id } });
        done++;
      }
      break;
    }
    case "review": {
      done = await requestReviews(user, ids);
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
