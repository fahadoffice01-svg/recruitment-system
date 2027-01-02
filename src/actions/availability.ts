"use server";

import { revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { requireSettings } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { STAFF_ROLES } from "@/lib/roles";
import { timeToMinute } from "@/lib/slots";
import { MAX_HOLIDAY_DAYS, daysBetween, isDay } from "@/lib/holidays";
import { zonedLocalToUtc } from "@/lib/zoned-time";
import { routing } from "@/i18n/routing";

export type AvailabilityState = { error?: "hoursInvalid" | "hoursEmpty" | "busyInvalid" | "holidayInvalid" | "holidayLeap" | "holidayLimit"; ok?: boolean } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

const refresh = () => {
  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/account", "layout");
};

/** أوقات الموظف الأسبوعية، أو أوقات العمل الافتراضية للمجموعة أو لشركة. شركة بلا أيام ترث أوقات المجموعة */
export async function saveHoursAction(_prev: AvailabilityState, formData: FormData): Promise<AvailabilityState> {
  const company = formData.get("scope") === "company";
  const { user, companyId } = company ? await requireSettings(localeFrom(formData), ["settings.manage"], formData) : { user: await requireRole(localeFrom(formData), STAFF_ROLES), companyId: null };
  const userId = company ? null : user.id;
  const custom = (company && !companyId) || formData.get("useCompany") !== "on";

  // خيار الوراثة أُلغي والأيام لم تظهر بعد: لا تُمحى الأوقات المحفوظة
  if (custom && !formData.has("start_0")) return { error: "hoursInvalid" };

  const windows: { userId: string | null; companyId: string | null; weekday: number; startMinute: number; endMinute: number }[] = [];
  if (custom) {
    for (let weekday = 0; weekday < 7; weekday++) {
      if (formData.get(`day_${weekday}`) !== "on") continue;
      const startMinute = timeToMinute(String(formData.get(`start_${weekday}`) ?? ""));
      const endMinute = timeToMinute(String(formData.get(`end_${weekday}`) ?? ""));
      if (startMinute == null || endMinute == null || endMinute <= startMinute) return { error: "hoursInvalid" };
      windows.push({ userId, companyId, weekday, startMinute, endMinute });
    }
    // بلا أيام تعني الوراثة، فلا تُحفظ خطأً مكان أوقات خاصة
    if (companyId && !windows.length) return { error: "hoursEmpty" };
  }
  await db.$transaction(async (tx) => {
    // حفظان في اللحظة نفسها يتتابعان، فيبقى الأخير وحده
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`availability:${userId ?? companyId ?? "company"}`}))`;
    await tx.availabilityWindow.deleteMany({ where: { userId, companyId } });
    await tx.availabilityWindow.createMany({ data: windows });
    if (!company) await tx.user.update({ where: { id: user.id }, data: { customAvailability: custom } });
  });
  if (company) await logActivity({ actorId: user.id, action: "availability.company_updated", entityType: "System", entityId: "availability", metadata: { companyId, inherited: !custom } });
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

const MAX_HOLIDAYS = 200;

/** إجازة رسمية للمجموعة كلها، أو تضيفها شركة لنفسها */
export async function addHolidayAction(_prev: AvailabilityState, formData: FormData): Promise<AvailabilityState> {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const text = (key: string) => String(formData.get(key) ?? "").trim();
  const [nameAr, nameEn, startsOn, endsOn] = [text("nameAr"), text("nameEn"), text("startsOn"), text("endsOn") || text("startsOn")];
  const named = [nameAr, nameEn].every((n) => n.length >= 2 && n.length <= 100);
  const length = isDay(startsOn) && isDay(endsOn) ? daysBetween(startsOn, endsOn) : 0;
  if (!named || length < 1 || length > MAX_HOLIDAY_DAYS) return { error: "holidayInvalid" };
  const yearly = formData.get("yearly") === "on";
  // 29 فبراير لا يعود كل سنة
  if (yearly && [startsOn, endsOn].some((d) => d.endsWith("02-29"))) return { error: "holidayLeap" };
  if ((await db.holiday.count({ where: { companyId } })) >= MAX_HOLIDAYS) return { error: "holidayLimit" };
  const { id } = await db.holiday.create({ data: { companyId, nameAr, nameEn, startsOn, endsOn, yearly } });
  await logActivity({ actorId: user.id, action: "holiday.added", entityType: "Holiday", entityId: id, metadata: { companyId, nameAr, startsOn, endsOn } });
  refresh();
  return { ok: true };
}

export async function deleteHolidayAction(formData: FormData) {
  const { user, companyId } = await requireSettings(localeFrom(formData), ["settings.manage"], formData);
  const id = String(formData.get("holidayId") ?? "");
  // مدير الشركة لا يحذف إجازة المجموعة
  const { count } = await db.holiday.deleteMany({ where: { id, companyId } });
  if (count) await logActivity({ actorId: user.id, action: "holiday.deleted", entityType: "Holiday", entityId: id, metadata: { companyId } });
  refresh();
}
