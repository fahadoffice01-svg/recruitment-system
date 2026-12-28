"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { requireCandidate } from "@/lib/dal";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { requireScoped } from "@/lib/scope-guard";
import { chosenOption } from "@/lib/talent-options";
import { endConsents, inviteToApply, recordConsent, type InviteError } from "@/lib/talent-pool";
import { isLeaveToken } from "@/lib/talent-token";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

export type PoolState = { error?: "changed" } | undefined;
export type TalentInviteState = { error?: InviteError; ok?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

/** الانضمام أو التمديد من صفحة الملف الشخصي */
export async function joinPoolAction(_prev: PoolState, formData: FormData): Promise<PoolState> {
  const locale = localeFrom(formData);
  const { user, profile } = await requireCandidate(locale);
  const option = await chosenOption(formData, locale);
  const id = option && (await db.$transaction((tx) => recordConsent(tx, profile.id, option, "ACCOUNT")));
  revalidatePath("/[locale]/account", "layout");
  if (!id) return { error: "changed" };
  await logActivity({ actorId: user.id, action: "talent_pool.joined", entityType: "TalentConsent", entityId: id });
}

export async function leavePoolAction(formData: FormData) {
  const { user, profile } = await requireCandidate(localeFrom(formData));
  await endConsents(profile.id, user.id, String(formData.get("consentId") ?? ""));
  revalidatePath("/[locale]/account", "layout");
}

/** المغادرة من رابط الرسالة دون دخول. زر في الصفحة، لأن برامج فحص البريد تفتح الروابط */
export async function leaveByLinkAction(formData: FormData) {
  const profileId = String(formData.get("p") ?? "");
  const locale = localeFrom(formData);
  if (!isLeaveToken(profileId, String(formData.get("t") ?? ""), process.env.AUTH_SECRET ?? "")) return redirect({ href: "/", locale });
  await endConsents(profileId, null);
  redirect({ href: "/talent-pool/leave?done=1", locale });
}

/** دعوة من بنك المواهب إلى التقديم. الموافقة وحد الدعوات يُفحصان مع القفل */
export async function inviteTalentAction(_prev: TalentInviteState, formData: FormData): Promise<TalentInviteState> {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const { error } = await inviteToApply(user, String(formData.get("profileId") ?? ""), String(formData.get("jobId") ?? ""));
  revalidatePath("/[locale]/dashboard/talent-pool", "page");
  return error ? { error } : { ok: true };
}
