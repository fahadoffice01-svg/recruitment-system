"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { requireCandidate } from "@/lib/dal";
import { closeMessages, messageBody, replyFromCandidate, sendToCandidate } from "@/lib/messages";
import { allowHit } from "@/lib/rate-limit";
import { requireScoped } from "@/lib/scope-guard";
import { routing } from "@/i18n/routing";

export type MessageState = { error?: string; ok?: boolean } | undefined;

const HOUR = 60 * 60 * 1000;
const CANDIDATE_PER_HOUR = 20;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

/** وقت آخر رسالة كانت ظاهرة في الصفحة */
function seenAt(formData: FormData): Date | null {
  const raw = String(formData.get("seen") ?? "");
  const date = new Date(raw);
  return raw && !Number.isNaN(date.getTime()) ? date : null;
}

function refresh() {
  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
}

export async function sendMessageAction(_prev: MessageState, formData: FormData): Promise<MessageState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const body = messageBody(formData);
  if (!body) return { error: "length" };
  if (!(await sendToCandidate(user.id, String(formData.get("applicationId") ?? ""), body, seenAt(formData)))) return { error: "closed" };
  refresh();
  return { ok: true };
}

export async function closeMessagesAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const seen = seenAt(formData);
  if (!seen) return;
  await closeMessages(user.id, String(formData.get("applicationId") ?? ""), seen);
  refresh();
}

export async function replyMessageAction(_prev: MessageState, formData: FormData): Promise<MessageState> {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  const body = messageBody(formData);
  if (!body) return { error: "length" };
  if (!allowHit(`message:${user.id}`, CANDIDATE_PER_HOUR, HOUR)) return { error: "tooMany" };
  if (!(await replyFromCandidate(profile.id, String(formData.get("applicationId") ?? ""), body))) return { error: "closed" };
  refresh();
  return { ok: true };
}
