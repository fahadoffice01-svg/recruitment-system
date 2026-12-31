import "server-only";
import { cityWhere } from "@/lib/cities";
import type { Sla } from "@/lib/company-settings";
import type { CurrentUser } from "@/lib/dal";
import { CANDIDATE_QUEUES, candidateQueueWhere } from "@/lib/overview";
import { applicationScope } from "@/lib/scope";
import type { Prisma } from "@/generated/prisma/client";
import type { ApplicationStatus } from "@/generated/prisma/enums";

export const APPLICATION_STATUSES: ApplicationStatus[] = ["ACTIVE", "REJECTED", "WITHDRAWN", "HIRED"];

/** تصفية صفحة المرشحين من الرابط. القائمة والملف المصدّر يقرآنها من هنا، فلا يختلف ما يُرى عما يُصدَّر */
export function candidateFilter(get: (key: string) => string | string[] | null | undefined) {
  const one = (key: string) => {
    const v = get(key);
    return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
  };
  return {
    q: one("q").slice(0, 100),
    job: one("job"),
    status: APPLICATION_STATUSES.find((s) => s === one("status")),
    tag: one("tag"),
    city: one("city").slice(0, 100),
    // مدينة قبل المتقدم العمل فيها، من مدن الوظيفة المختارة
    site: one("site").slice(0, 100),
    rating: Math.min(Math.max(Math.trunc(Number(one("rating"))) || 0, 0), 5),
    queue: CANDIDATE_QUEUES.find((x) => x === one("queue")),
  };
}
export type CandidateFilter = ReturnType<typeof candidateFilter>;

/** ما اختير من التصفية فقط، للروابط والحقول المخفية */
export const filterEntries = (filter: CandidateFilter) => Object.entries(filter).flatMap(([key, value]) => (value ? [[key, String(value)] as [string, string]] : []));

export function candidateWhere(user: Pick<CurrentUser, "companyId">, { q, job, status, tag, city, site, rating, queue }: CandidateFilter, now: Date, sla: Sla): Prisma.ApplicationWhereInput {
  const contains = { contains: q, mode: "insensitive" } as const;
  return {
    ...applicationScope(user),
    ...(job ? { jobId: job } : {}),
    ...(status ? { status } : {}),
    ...(queue ? { AND: [candidateQueueWhere(queue, now, sla)] } : {}),
    ...(tag ? { tags: { some: { tag: { name: tag } } } } : {}),
    ...(city ? { profile: cityWhere(city) } : {}),
    ...(site ? { cities: { has: site } } : {}),
    ...(rating ? { rating: { gte: rating } } : {}),
    ...(q ? { OR: [{ profile: { user: { name: contains } } }, { profile: { user: { email: contains } } }, { resume: { extractedText: contains } }, { coverLetter: contains }] } : {}),
  };
}
