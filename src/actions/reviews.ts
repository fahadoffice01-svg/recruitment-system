"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { requireRole } from "@/lib/dal";
import { requireScoped } from "@/lib/scope-guard";
import { decideReview, requestReviews } from "@/lib/manager-review";
import { JOB_EDITORS, STAFF_ROLES } from "@/lib/roles";
import { routing } from "@/i18n/routing";
import type { PipelineState } from "./pipeline";

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

export async function requestReviewAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireScoped(localeFrom(formData), JOB_EDITORS, formData);
  const sent = await requestReviews(user, [String(formData.get("applicationId") ?? "")]);
  revalidatePath("/[locale]/dashboard", "layout");
  return sent ? { ok: true } : { error: "reviewNotSent" };
}

export async function decideReviewAction(_prev: PipelineState, formData: FormData): Promise<PipelineState> {
  const user = await requireRole(localeFrom(formData), STAFF_ROLES);
  const accept = formData.get("decision") === "accept";
  const comment = String(formData.get("comment") ?? "").trim().slice(0, 1000) || null;
  if (!accept && !comment) return { error: "declineReasonRequired" };
  const decided = await decideReview(user, String(formData.get("reviewId") ?? ""), accept, comment);
  revalidatePath("/[locale]/dashboard", "layout");
  return decided ? { ok: true } : { error: "reviewChanged" };
}
