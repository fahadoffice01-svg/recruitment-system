import "server-only";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole, type CurrentUser } from "@/lib/dal";
import { companyOptions } from "@/lib/companies";
import { redirect } from "@/i18n/navigation";
import { covers } from "@/lib/scope";
import type { Access } from "@/lib/roles";

/** حقول النماذج التي تشير إلى سجل يتبع شركة. حقل جديد من هذا النوع يُضاف هنا، ويذكّر به اختبار scope.test.ts */
const RECORDS: { fields: string[]; count: (ids: string[], outside: { not: string }) => Promise<number> }[] = [
  { fields: ["jobId"], count: (ids, outside) => db.job.count({ where: { id: { in: ids }, companyId: outside } }) },
  { fields: ["applicationId", "ids"], count: (ids, outside) => db.application.count({ where: { id: { in: ids }, job: { companyId: outside } } }) },
  { fields: ["interviewId"], count: (ids, outside) => db.interview.count({ where: { id: { in: ids }, application: { job: { companyId: outside } } } }) },
  { fields: ["noteId"], count: (ids, outside) => db.note.count({ where: { id: { in: ids }, application: { job: { companyId: outside } } } }) },
  { fields: ["stageId"], count: (ids, outside) => db.pipelineStage.count({ where: { id: { in: ids }, job: { companyId: outside } } }) },
  { fields: ["runId", "runIds"], count: (ids, outside) => db.automationRun.count({ where: { id: { in: ids }, job: { companyId: outside } } }) },
];
export const SCOPED_FIELDS = RECORDS.flatMap((r) => r.fields);

/** كل سجل يذكره النموذج يتبع شركة الموظف. سجل حُذف بعد فتح الصفحة يتخطاه الإجراء نفسه */
export async function formInScope(user: Pick<CurrentUser, "companyId">, formData: FormData): Promise<boolean> {
  const { companyId } = user;
  if (!companyId) return true;
  for (const { fields, count } of RECORDS) {
    const ids = [...new Set(fields.flatMap((f) => formData.getAll(f)).map((v) => String(v).trim()))].filter(Boolean);
    if (ids.length && (await count(ids, { not: companyId })) > 0) return false;
  }
  return true;
}

/** إجراء لفريق التوظيف على سجلات شركته فقط، ولو عُدّل النموذج يدويًا */
export async function requireScoped(locale: string, access: Access, formData: FormData): Promise<CurrentUser> {
  const user = await requireRole(locale, access);
  if (!(await formInScope(user, formData))) return redirect({ href: "/dashboard", locale });
  return user;
}

/** حفظ إعداد: يعيد الشركة التي يخصها، أو null للمجموعة. موظف الشركة يعدّل إعداد شركته وحدها */
export async function requireSettings(locale: string, access: Access, formData: FormData): Promise<{ user: CurrentUser; companyId: string | null }> {
  const user = await requireRole(locale, access);
  const chosen = String(formData.get("companyId") ?? "") || user.companyId;
  if (!chosen) return { user, companyId: null };
  if (!covers(user, chosen) || !(await db.company.count({ where: { id: chosen } }))) return redirect({ href: "/dashboard", locale });
  return { user, companyId: chosen };
}

/** شركة وحيدة لها إعداد يخصها: يبقى التبويب ظاهرًا، وإلا بدا إعداد المجموعة ساريًا وهو ليس كذلك */
async function hasOverrides() {
  const some = { some: {} };
  const own = [{ automationRules: some }, { emailTemplates: some }, { hours: some }, { holidays: some }, { stageTemplates: some }, { messageTemplates: some }, { stageTemplateId: { not: null } }, { customRules: { some: { archivedAt: null } } }];
  return (await db.company.count({ where: { archivedAt: null, OR: own } })) > 0;
}

/** صفحة إعدادات: لموظف الشركة شركته، ولمن نطاقه المجموعة ما اختاره في الرابط أو المجموعة نفسها */
export async function settingsPage(locale: string, access: Access, searchParams: Promise<Record<string, string | string[] | undefined>>) {
  const user = await requireRole(locale, access);
  const companies = await companyOptions(user, locale);
  const { company } = await searchParams;
  const companyId = user.companyId ?? companies.find((c) => c.id === company)?.id ?? null;
  // شركة أُرشفت أو رابط خاطئ: عرض إعدادات المجموعة بدلها قد يجعل التعديل يسري على الكل
  if (company && !companyId) notFound();
  return { user, companies, companyId, tabs: !user.companyId && (companies.length > 1 || !!companyId || (await hasOverrides())) };
}

/** إجراء يمس كل الشركات معًا، كإيقاف الأتمتة كلها: لمن نطاقه المجموعة */
export async function requireGroup(locale: string, access: Access): Promise<CurrentUser> {
  const user = await requireRole(locale, access);
  if (user.companyId) return redirect({ href: "/dashboard", locale });
  return user;
}
