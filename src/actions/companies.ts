"use server";

import { revalidatePath, updateTag } from "next/cache";
import { after } from "next/server";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { logActivity } from "@/lib/activity";
import { DEPARTMENTS_TAG, JOBS_TAG } from "@/lib/jobs";
import { removeLogo, storeLogo } from "@/lib/logo";
import { inTransaction } from "@/lib/transaction";
import { companySchema } from "@/lib/validation";
import { routing } from "@/i18n/routing";

export type CompanyState = { error?: "invalid" | "companyChanged" | "openJobs" | "lastCompany" | "logoType" | "logoTooLarge" | "logoStorage"; ok?: boolean } | undefined;

function requireAdmin(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return requireRole(hasLocale(routing.locales, value) ? value : routing.defaultLocale, ["ADMIN"]);
}

/** اسم الشركة يظهر في صفحة الوظائف العامة */
function refresh() {
  updateTag(JOBS_TAG);
  updateTag(DEPARTMENTS_TAG);
  revalidatePath("/[locale]/dashboard", "layout");
}

/** إضافة شركة أو تعديل اسمها */
export async function saveCompanyAction(_prev: CompanyState, formData: FormData): Promise<CompanyState> {
  const admin = await requireAdmin(formData);
  const parsed = companySchema.safeParse({ nameAr: formData.get("nameAr"), nameEn: formData.get("nameEn"), requireRequisition: formData.get("requireRequisition"), talentPoolMonths: formData.get("talentPoolMonths") ?? undefined });
  if (!parsed.success) return { error: "invalid" };
  let id = String(formData.get("companyId") ?? "");
  if (id) {
    const seen = new Date(String(formData.get("version") ?? ""));
    if (Number.isNaN(seen.getTime())) return { error: "companyChanged" };
    const saved = await db.company.updateMany({ where: { id, updatedAt: seen }, data: parsed.data });
    if (saved.count !== 1) return { error: "companyChanged" };
  } else {
    ({ id } = await db.company.create({ data: parsed.data, select: { id: true } }));
  }
  await logActivity({ actorId: admin.id, action: "company.saved", entityType: "Company", entityId: id, metadata: parsed.data });
  refresh();
  return { ok: true };
}

/** أرشفة شركة أو إعادتها. لا تُؤرشف شركة لها وظيفة لم تُغلق، ولا آخر شركة عاملة */
export async function archiveCompanyAction(_prev: CompanyState, formData: FormData): Promise<CompanyState> {
  const admin = await requireAdmin(formData);
  const id = String(formData.get("companyId") ?? "");
  const archive = formData.get("change") === "archive";
  let error: NonNullable<CompanyState>["error"] = "companyChanged";
  const done = await inTransaction(async (tx) => {
    // قفل كل الشركات يمنع أرشفة آخر شركتين معًا، ونشر وظيفة في شركة تُؤرشف الآن
    await tx.$queryRaw`SELECT "id" FROM "Company" ORDER BY "id" FOR UPDATE`;
    if (archive) {
      if (!(await tx.company.count({ where: { id: { not: id }, archivedAt: null } }))) {
        error = "lastCompany";
        return false;
      }
      if (await tx.job.count({ where: { companyId: id, OR: [{ status: { in: ["PENDING_APPROVAL", "SCHEDULED", "PUBLISHED"] } }, { status: "REQUESTED", approvals: { some: { status: "PENDING" } } }] } })) {
        error = "openJobs";
        return false;
      }
    }
    const changed = await tx.company.updateMany({ where: { id, archivedAt: archive ? null : { not: null } }, data: { archivedAt: archive ? new Date() : null } });
    return changed.count === 1;
  });
  if (!done) return { error };
  await logActivity({ actorId: admin.id, action: archive ? "company.archived" : "company.restored", entityType: "Company", entityId: id });
  refresh();
  return { ok: true };
}

/** رفع شعار الشركة أو استبداله أو حذفه. الملف السابق يُحذف بعد تسجيل الجديد */
export async function setLogoAction(_prev: CompanyState, formData: FormData): Promise<CompanyState> {
  const admin = await requireAdmin(formData);
  const id = String(formData.get("companyId") ?? "");
  let logo: string | null = null;
  if (formData.get("change") !== "remove") {
    const stored = await storeLogo(formData.get("logo"));
    if ("error" in stored) return stored;
    logo = stored.logo;
  }
  // الشعار الذي رآه المدير في صفحته، حتى لا يحذف شعارًا رفعه زميله بعدها
  const seen = String(formData.get("current") ?? "") || null;
  let saved = false;
  try {
    // SQL مباشر حتى لا يتغير updatedAt، فلا يتعارض مع زميل يعدّل الاسم
    saved = (await db.$executeRaw`UPDATE "Company" SET "logo" = ${logo} WHERE "id" = ${id} AND "logo" IS NOT DISTINCT FROM ${seen}`) === 1;
  } finally {
    if (!saved && logo) await removeLogo(logo);
  }
  if (!saved) return { error: "companyChanged" };
  refresh();
  // بعد الرد، فلا يؤخر التخزين تحديث الصفحات
  if (seen) after(() => removeLogo(seen));
  await logActivity({ actorId: admin.id, action: logo ? "company.logo_set" : "company.logo_removed", entityType: "Company", entityId: id });
  return { ok: true };
}
