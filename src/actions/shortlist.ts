"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireScoped } from "@/lib/scope-guard";
import { requestReviews } from "@/lib/manager-review";
import { moveApplications } from "@/lib/move-applications";
import { JOB_EDITORS } from "@/lib/roles";
import { MAX_SHORTLIST, shortlistStages } from "@/lib/shortlist";
import { routing } from "@/i18n/routing";

export type ShortlistState = { error?: "bulkEmpty" | "bulkTooMany" | "invalidStage"; moved?: number; sent?: number; skipped?: number } | undefined;

/** تأكيد القائمة المختصرة: نقل من اختارهم الأخصائي إلى المرحلة التالية، وإبلاغ المدير المباشر برسالة واحدة */
export async function shortlistAction(_prev: ShortlistState, formData: FormData): Promise<ShortlistState> {
  const raw = String(formData.get("locale") ?? "");
  const user = await requireScoped(hasLocale(routing.locales, raw) ? raw : routing.defaultLocale, JOB_EDITORS, formData);
  const ids = [...new Set(formData.getAll("ids").map(String))].filter(Boolean);
  if (ids.length === 0) return { error: "bulkEmpty" };
  if (ids.length > MAX_SHORTLIST) return { error: "bulkTooMany" };

  const jobId = String(formData.get("jobId") ?? "");
  const stages = await db.pipelineStage.findMany({ where: { jobId }, orderBy: { order: "asc" }, select: { id: true, kind: true, order: true } });
  const { first, next } = shortlistStages(stages);
  if (!first || !next) return { error: "invalidStage" };
  const moved = await moveApplications(user.id, ids, { ...next, jobId }, first.id);
  // من قبله المدير سابقًا لا يُسأل عنه مرة أخرى
  const accepted = await db.managerReview.findMany({ where: { applicationId: { in: moved }, isLatest: true, status: "ACCEPTED" }, select: { applicationId: true } });
  const known = new Set(accepted.map((r) => r.applicationId));
  const sent = await requestReviews(user, moved.filter((id) => !known.has(id)));

  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
  return { moved: moved.length, sent, skipped: ids.length - moved.length };
}
