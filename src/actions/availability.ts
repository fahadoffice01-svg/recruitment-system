"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { requireGroup } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { JOB_APPROVERS, STAFF_ROLES } from "@/lib/roles";
import { timeToMinute } from "@/lib/slots";
import { zonedLocalToUtc } from "@/lib/zoned-time";
import { routing } from "@/i18n/routing";

export type AvailabilityState = { error?: "hoursInvalid" | "busyInvalid"; ok?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const refresh = () => {
  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
};

/** أوقات الموظف الأسبوعية، أو أوقات الشركة الافتراضية لمدير التوظيف */
export async function saveHoursAction(_prev: AvailabilityState, formData: FormData): Promise<AvailabilityState> {
  const company = formData.get("scope") === "company";
  const user = company ? await requireGroup(localeFrom(formData), JOB_APPROVERS) : await requireRole(localeFrom(formData), STAFF_ROLES);
  const userId = company ? null : user.id;
  const custom = company || formData.get("useCompany") !== "on";

  const windows: { userId: string | null; weekday: number; startMinute: number; endMinute: number }[] = [];
  if (custom) {
    for (let weekday = 0; weekday < 7; weekday++) {
      if (formData.get(`day_${weekday}`) !== "on") continue;
      const startMinute = timeToMinute(String(formData.get(`start_${weekday}`) ?? ""));
      const endMinute = timeToMinute(String(formData.get(`end_${weekday}`) ?? ""));
      if (startMinute == null || endMinute == null || endMinute <= startMinute) return { error: "hoursInvalid" };
      windows.push({ userId, weekday, startMinute, endMinute });
    }
  }
  await db.$transaction(async (tx) => {
    // حفظان في اللحظة نفسها يتتابعان، فيبقى الأخير وحده
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`availability:${userId ?? "company"}`}))`;
    await tx.availabilityWindow.deleteMany({ where: { userId } });
    await tx.availabilityWindow.createMany({ data: windows });
    if (!company) await tx.user.update({ where: { id: user.id }, data: { customAvailability: custom } });
  });
  if (company) await logActivity({ actorId: user.id, action: "availability.company_updated", entityType: "System", entityId: "availability" });
  refresh();
  return { ok: true };
}

const MAX_BUSY_MS = 366 * 86_400_000;

export async function addBusyAction(_prev: AvailabilityState, formData: FormData): Promise<AvailabilityState> {
  const user = await requireRole(localeFrom(formData), STAFF_ROLES);
  const startsAt = zonedLocalToUtc(String(formData.get("startsAt") ?? ""));
  const endsAt = zonedLocalToUtc(String(formData.get("endsAt") ?? ""));
  if (!startsAt || !endsAt || endsAt <= startsAt || endsAt < new Date() || endsAt.getTime() - startsAt.getTime() > MAX_BUSY_MS) return { error: "busyInvalid" };
  await db.busyTime.create({ data: { userId: user.id, startsAt, endsAt, note: String(formData.get("note") ?? "").trim().slice(0, 200) || null } });
  refresh();
  return { ok: true };
}

export async function deleteBusyAction(formData: FormData) {
  const user = await requireRole(localeFrom(formData), STAFF_ROLES);
  await db.busyTime.deleteMany({ where: { id: String(formData.get("busyId") ?? ""), userId: user.id } });
  refresh();
}
