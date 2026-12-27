import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import type { Prisma } from "@/generated/prisma/client";

/** الشركات العاملة ضمن نطاق الموظف، والأقدم أولًا. الواجهة تخفي اختيار الشركة ما دامت واحدة */
export async function companyOptions(user: Pick<CurrentUser, "companyId">, locale: string) {
  const rows = await db.company.findMany({
    where: { archivedAt: null, ...(user.companyId ? { id: user.companyId } : {}) },
    orderBy: { createdAt: "asc" },
    select: { id: true, nameAr: true, nameEn: true },
  });
  return rows.map((c) => ({ id: c.id, name: locale === "ar" ? c.nameAr : c.nameEn }));
}

/** قفل الشركة حتى نهاية المعاملة: الأرشفة تنتظر، فلا تُنشر وظيفة لشركة تُؤرشف الآن */
export async function companyArchived(tx: Prisma.TransactionClient, companyId: string) {
  const [company] = await tx.$queryRaw<{ archivedAt: Date | null }[]>`SELECT "archivedAt" FROM "Company" WHERE "id" = ${companyId} FOR SHARE`;
  return !!company?.archivedAt;
}

/** الشركة التي يُنشأ فيها قسم أو وظيفة: شركة الموظف، أو ما اختاره، أو الوحيدة إن لم يوجد غيرها */
export async function companyFor(user: Pick<CurrentUser, "companyId">, chosen: string | null | undefined, tx: Prisma.TransactionClient = db): Promise<string | null> {
  if (user.companyId && chosen && chosen !== user.companyId) return null;
  const id = user.companyId ?? chosen;
  const active = await tx.company.findMany({ where: { archivedAt: null, ...(id ? { id } : {}) }, select: { id: true }, take: 2 });
  return active.length === 1 ? active[0].id : null;
}
