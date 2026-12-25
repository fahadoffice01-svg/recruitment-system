import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/dal";
import { Prisma } from "@/generated/prisma/client";

export type DuplicateReason = "PHONE" | "NAME_CITY";
export type Duplicate = { profileId: string; reasons: DuplicateReason[] };

/**
 * حسابات أخرى تقدمت بطلبات وقد تكون للشخص نفسه: الجوال نفسه، أو الاسم والمدينة معًا.
 * موظف شركة ينبَّه بمن تقدم إلى شركته فقط، فلا يعرف طلبات المتقدم عند غيرها.
 * تنبيه للموظف فقط: لا يُدمج شيء ولا يُستبعد أحد بسببه.
 * phone_key وtext_key دالتان في قاعدة البيانات مع فهرس لكل منهما (migration screening_scores).
 */
export async function findDuplicates(user: Pick<CurrentUser, "companyId">, profileIds: string[]): Promise<Map<string, Duplicate[]>> {
  const found = new Map<string, Duplicate[]>();
  if (!profileIds.length) return found;
  const rows = await db.$queryRaw<{ id: string; otherId: string; reason: DuplicateReason }[]>`
    WITH mine AS (
      SELECT p."id", phone_key(p."phone") AS phone, text_key(u."name") AS name, text_key(p."city") AS city
      FROM "CandidateProfile" p JOIN "User" u ON u."id" = p."userId" WHERE p."id" = ANY(${profileIds})
    ), pairs AS (
      SELECT m."id", o."id" AS "otherId", 'PHONE' AS reason
        FROM mine m JOIN "CandidateProfile" o ON phone_key(o."phone") = m.phone
        WHERE length(m.phone) = 9
      UNION ALL
      SELECT m."id", o."id", 'NAME_CITY'
        FROM mine m JOIN "User" u ON text_key(u."name") = m.name JOIN "CandidateProfile" o ON o."userId" = u."id"
        WHERE m.name <> '' AND m.city <> '' AND text_key(o."city") = m.city
    )
    SELECT * FROM pairs x WHERE x."id" <> x."otherId"
      AND EXISTS (SELECT 1 FROM "Application" a WHERE a."profileId" = x."otherId" ${user.companyId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "Job" j WHERE j."id" = a."jobId" AND j."companyId" = ${user.companyId})` : Prisma.empty})`;
  for (const { id, otherId, reason } of rows) {
    const list = found.get(id) ?? [];
    const known = list.find((d) => d.profileId === otherId);
    if (known) known.reasons.push(reason);
    else list.push({ profileId: otherId, reasons: [reason] });
    found.set(id, list);
  }
  return found;
}
