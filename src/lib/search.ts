import "server-only";
import type { CurrentUser } from "@/lib/dal";
import { db } from "@/lib/db";
import { phoneDigits, searchWords, type SearchWord } from "@/lib/search-words";
import { Prisma } from "@/generated/prisma/client";
import type { ApplicationStatus } from "@/generated/prisma/enums";

/**
 * البحث بالنص. search_key في قاعدة البيانات (migration search_index) توحّد صور الكتابة، ولكل حقل فهرس عليها.
 * النتيجة معرّفات تُضاف إلى شروط الصفحة، فالنطاق والتصفية يبقيان في مكانهما.
 */

/** حد ما يُمرر من معرّفات في استعلام واحد. ما زاد عنه يُعلَم بـ broad، فتطلب الصفحة تضييق البحث بدل أن تعرض نقصًا بلا تنبيه */
const LIMIT = 30_000;

type Found = { ids: string[]; broad: boolean };
const NONE: Found = { ids: [], broad: false };
const found = (rows: { id: string }[]): Found => ({ ids: rows.slice(0, LIMIT).map((r) => r.id), broad: rows.length > LIMIT });

const any = (parts: Prisma.Sql[]) => Prisma.sql`(${Prisma.join(parts, " OR ")})`;
const every = (words: SearchWord[], match: (w: SearchWord) => Prisma.Sql) => Prisma.sql`(${Prisma.join(words.map(match), " AND ")})`;
const inName = (column: Prisma.Sql, w: SearchWord) => Prisma.sql`search_key(${column}) LIKE search_key(${w.like})`;
/** عمود searchKey المحفوظ للسيرة ولرسالة التقديم */
const inText = (w: SearchWord) => Prisma.sql`"searchKey" LIKE search_key(${w.like})${w.whole ? Prisma.sql` AND "searchKey" ~ search_key(${w.whole})` : Prisma.empty}`;

/** طلبات في اسم صاحبها أو بريده أو سيرته أو رسالته كل كلمات البحث، أو جواله ما كُتب */
export async function searchApplications(q: string, { companyId, jobId, status }: { companyId: string | null; jobId?: string; status?: ApplicationStatus }): Promise<Found> {
  const words = searchWords(q);
  const phone = phoneDigits(q);
  if (!words.length) return NONE;
  const byWords = every(words, (w) =>
    any([
      Prisma.sql`a."profileId" IN (SELECT p."id" FROM "User" u JOIN "CandidateProfile" p ON p."userId" = u."id" WHERE ${inName(Prisma.sql`u."name"`, w)} OR ${inName(Prisma.sql`u."email"`, w)})`,
      Prisma.sql`a."resumeId" IN (SELECT "id" FROM "Resume" WHERE ${inText(w)})`,
      Prisma.sql`a."id" IN (SELECT "id" FROM "Application" WHERE ${inText(w)})`,
    ]),
  );
  const byPhone = phone ? Prisma.sql` OR a."profileId" IN (SELECT "id" FROM "CandidateProfile" WHERE phone_key("phone") LIKE ${`%${phone}%`})` : Prisma.empty;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT a."id" FROM "Application" a
    WHERE (${byWords}${byPhone})
      ${jobId ? Prisma.sql`AND a."jobId" = ${jobId}` : Prisma.empty}
      ${status ? Prisma.sql`AND a."status"::text = ${status}` : Prisma.empty}
      ${companyId ? Prisma.sql`AND a."jobId" IN (SELECT "id" FROM "Job" WHERE "companyId" = ${companyId})` : Prisma.empty}
    ORDER BY a."submittedAt" DESC LIMIT ${LIMIT + 1}`;
  return found(rows);
}

/**
 * أشخاص بنك المواهب: الاسم أو السيرة أو مسمى طلب سابق ضمن نطاق الموظف. بلا بريد ولا جوال، فهما لا يظهران فيه.
 * among: حصر البحث في أشخاص معينين. ومدة الموافقة يفحصها pooledWhere
 */
export async function searchPool(q: string, { user, companies, among }: { user: Pick<CurrentUser, "companyId">; companies: string[]; among?: string[] }): Promise<Found> {
  const words = searchWords(q);
  if (!words.length) return NONE;
  const byWords = every(words, (w) =>
    any([
      Prisma.sql`p."userId" IN (SELECT u."id" FROM "User" u WHERE ${inName(Prisma.sql`u."name"`, w)})`,
      Prisma.sql`p."id" IN (SELECT "profileId" FROM "Resume" WHERE ${inText(w)})`,
      Prisma.sql`p."id" IN (SELECT a."profileId" FROM "Application" a JOIN "Job" j ON j."id" = a."jobId"
        WHERE (${inName(Prisma.sql`j."titleAr"`, w)} OR ${inName(Prisma.sql`j."titleEn"`, w)}) ${user.companyId ? Prisma.sql`AND j."companyId" = ${user.companyId}` : Prisma.empty})`,
    ]),
  );
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT p."id" FROM "CandidateProfile" p
    WHERE EXISTS (SELECT 1 FROM "TalentConsent" c WHERE c."profileId" = p."id" AND c."endedAt" IS NULL AND c."companyIds" && ${companies})
      ${among ? Prisma.sql`AND p."id" = ANY(${among})` : Prisma.empty}
      AND ${byWords}
    ORDER BY p."updatedAt" DESC LIMIT ${LIMIT + 1}`;
  return found(rows);
}

/** وظائف في مسماها كل كلمات البحث، بالعربية أو الإنجليزية */
export async function searchJobs(q: string): Promise<string[]> {
  const words = searchWords(q);
  if (!words.length) return [];
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT j."id" FROM "Job" j
    WHERE ${every(words, (w) => any([inName(Prisma.sql`j."titleAr"`, w), inName(Prisma.sql`j."titleEn"`, w)]))}
    ORDER BY j."updatedAt" DESC LIMIT ${LIMIT}`;
  return rows.map((r) => r.id);
}
