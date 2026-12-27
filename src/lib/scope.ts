import "server-only";
import type { CurrentUser } from "@/lib/dal";
import type { Prisma } from "@/generated/prisma/client";

/**
 * نطاق الموظف: شركة واحدة، أو المجموعة كلها إن كان companyId فارغًا.
 * كل قائمة وعدد وتصدير يمر من jobScope أو applicationScope، وكل إجراء لفريق التوظيف يبدأ بـ requireScoped (scope-guard.ts).
 */
type Scoped = Pick<CurrentUser, "companyId">;

/** كل ما في الشركة، ومعه طلبات الاحتياج التي لم تُعتمد بعد */
export const companyJobs = (user: Scoped): Prisma.JobWhereInput => (user.companyId ? { companyId: user.companyId } : {});
/** الوظائف. طلب الاحتياج لا يصير وظيفة قبل اعتماده. NOT حتى لا يمحو شرط status يضاف بجانبه */
export const jobScope = (user: Scoped): Prisma.JobWhereInput => ({ ...companyJobs(user), NOT: { status: "REQUESTED" } });
export const applicationScope = (user: Scoped): Prisma.ApplicationWhereInput => (user.companyId ? { job: companyJobs(user) } : {});

/** من يعمل على وظائف الشركة: موظفوها ومن نطاقه المجموعة. وفارغ يعني من نطاقه المجموعة وحده */
export const staffOf = (companyId: string | null): Prisma.UserWhereInput => (companyId ? { OR: [{ companyId: null }, { companyId }] } : { companyId: null });

export const covers = (user: Scoped, companyId: string) => !user.companyId || user.companyId === companyId;
