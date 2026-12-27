import "server-only";
import { companyJobs, staffOf } from "@/lib/scope";
import { JOB_VIEWERS, allows, can, holdersOf, permissionsOf } from "@/lib/roles";
import type { CurrentUser } from "@/lib/dal";
import type { Prisma } from "@/generated/prisma/client";

/** طلبات الاحتياج التي يراها الموظف: ما قدّمه أو سُمّي مديرًا مباشرًا له، ولفريق التوظيف كل طلبات نطاقه */
export function requisitionScope(user: CurrentUser): Prisma.JobWhereInput {
  return {
    AND: [companyJobs(user), { requisition: { isNot: null } }],
    ...(allows(user, JOB_VIEWERS) ? {} : { OR: [{ createdById: user.id }, { hiringManagerId: user.id }] }),
  };
}

/** من يستطيع تجهيز وظائف الشركة: كل من له صلاحية تعديل الوظائف، ومدراء النظام */
export const recruiterWhere = (companyId: string): Prisma.UserWhereInput => ({
  isActive: true,
  AND: [{ OR: [holdersOf("jobs.edit"), { role: "ADMIN" }] }, staffOf(companyId)],
});

/**
 * الأخصائي الذي تُسند إليه وظيفة اعتُمد طلب احتياجها: آخر من عمل على القسم نفسه، وإلا فالأقل وظائف مفتوحة.
 * من يعتمد الوظائف لا تُسند إليه تلقائيًا إلا إن لم يوجد غيره. وفارغ إن لم يوجد أحد، فتظهر الوظيفة لمن يعتمد.
 */
export async function pickRecruiter(tx: Prisma.TransactionClient, job: { companyId: string; departmentId: string | null }): Promise<string | null> {
  const staff = await tx.user.findMany({
    where: { isActive: true, AND: [holdersOf("jobs.edit"), staffOf(job.companyId)] },
    orderBy: { createdAt: "asc" },
    select: { id: true, role: true, customRole: { select: { permissions: true } }, _count: { select: { recruitedJobs: { where: { status: { notIn: ["REQUESTED", "CLOSED"] } } } } } },
  });
  const recruits = staff.map((u) => ({ ...u, permissions: permissionsOf(u) })).filter((u) => can(u, "candidates.manage"));
  const specialists = recruits.filter((u) => !can(u, "jobs.approve"));
  const pool = specialists.length ? specialists : recruits;
  if (!pool.length) return null;
  const last = job.departmentId
    ? await tx.job.findFirst({
        where: { departmentId: job.departmentId, status: { not: "REQUESTED" }, recruiterId: { in: pool.map((u) => u.id) } },
        orderBy: { createdAt: "desc" },
        select: { recruiterId: true },
      })
    : null;
  return last?.recruiterId ?? pool.reduce((a, b) => (b._count.recruitedJobs < a._count.recruitedJobs ? b : a)).id;
}
