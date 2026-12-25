import "server-only";
import { db } from "@/lib/db";
import { requireRole, type CurrentUser } from "@/lib/dal";
import { redirect } from "@/i18n/navigation";
import type { Role } from "@/generated/prisma/enums";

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
export async function requireScoped(locale: string, roles: readonly Role[], formData: FormData): Promise<CurrentUser> {
  const user = await requireRole(locale, roles);
  if (!(await formInScope(user, formData))) return redirect({ href: "/dashboard", locale });
  return user;
}

/** إعدادات تسري على كل الشركات (الأتمتة والقوالب وأوقات العمل): لمن نطاقه المجموعة */
export async function requireGroup(locale: string, roles: readonly Role[]): Promise<CurrentUser> {
  const user = await requireRole(locale, roles);
  if (user.companyId) return redirect({ href: "/dashboard", locale });
  return user;
}
