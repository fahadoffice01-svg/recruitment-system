import "server-only";
import { db } from "@/lib/db";
import { INVITE_GAP_DAYS, invitableJob, pooledWhere } from "@/lib/talent-pool";
import type { Prisma } from "@/generated/prisma/client";

/** تُفحص الوظيفة كل دقيقة خلال هذه المدة من أول نشر لها. ما نُشر قبلها لا يُقترح له */
export const MATCH_WINDOW_MINUTES = 60;

export const fitSelect = { id: true, companyId: true, departmentId: true, titleAr: true, titleEn: true, minExperience: true, location: true, otherLocations: true } satisfies Prisma.JobSelect;
export type FitJob = Prisma.JobGetPayload<{ select: typeof fitSelect }>;

/** المقارنة دون حالة الأحرف تصير ILIKE، فتُحمى رموزه في المسمى */
const same = (value: string) => ({ equals: value.trim().replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const });

// حروف وأرقام عربية ولاتينية دون التطويل. مكتوبة صراحة فلا تعتمد على لغة قاعدة البيانات
const WORD = "0-9A-Za-z\u00C0-\u024F\u0620-\u063A\u0641-\u064A\u0660-\u0669";

/** المسمى ككلمات كاملة، فلا يطابق IT كلمة with. ويُقبل قبله حرف العطف أو الجر و«ال» */
export function titlePattern(title: string): string {
  const words = title.trim().split(/\s+/).map((w) => w.replace(/[\\^$.*+?()[\]{}|-]/g, "\\$&"));
  return `(^|[^${WORD}])[وف]?[بكل]?(ال)?${words.join("\\s+")}($|[^${WORD}])`;
}

export type Fit = { applied: boolean; resume: boolean };

/**
 * من يناسب الوظيفة من بنك المواهب، وسبب كل شخص: طلب سابق في الشركة نفسها بالمسمى أو القسم نفسه، أو سيرته الأحدث تذكر المسمى،
 * وخبرة لا تقل عن المطلوب. من لم يذكر خبرته يبقى ويظهر ذلك بجانب اسمه، فنقص الملف ليس دليلًا على نقص الخبرة.
 * لا تدخل المدينة ولا التقييم ولا سبب رفض سابق، ولا يُستبعد من رُفض من قبل. ومن عُيّن في الشركة لا يُقترح.
 */
export async function findFit(job: FitJob, now = new Date(), extra: Prisma.CandidateProfileWhereInput = {}): Promise<Map<string, Fit>> {
  const { companyId, departmentId } = job;
  const people = await db.candidateProfile.findMany({
    where: {
      AND: [
        extra,
        pooledWhere([companyId], now),
        { applications: { none: { OR: [{ jobId: job.id }, { status: "HIRED", job: { companyId } }] } } },
        job.minExperience ? { OR: [{ yearsOfExperience: { gte: job.minExperience } }, { yearsOfExperience: null }] } : {},
      ],
    },
    select: {
      id: true,
      // الأحدث وحدها، وهي التي يفتحها الأخصائي من القائمة
      resumes: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true } },
      applications: { where: { job: { companyId, OR: [{ titleAr: same(job.titleAr) }, { titleEn: same(job.titleEn) }, ...(departmentId ? [{ departmentId }] : [])] } }, take: 1, select: { id: true } },
    },
  });
  const resumeIds = people.flatMap((p) => p.resumes.map((r) => r.id));
  // سير أهل بنك المواهب وحدهم، لا كل السير
  const mentioned = resumeIds.length
    ? await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Resume" WHERE "id" = ANY(${resumeIds}) AND ("extractedText" ~* ${titlePattern(job.titleAr)} OR "extractedText" ~* ${titlePattern(job.titleEn)})`
    : [];
  const matched = new Set(mentioned.map((r) => r.id));
  const fits = new Map<string, Fit>();
  for (const p of people) {
    const fit = { applied: p.applications.length > 0, resume: p.resumes.some((r) => matched.has(r.id)) };
    if (fit.applied || fit.resume) fits.set(p.id, fit);
  }
  return fits;
}

/** وظائف نُشرت حديثًا ولها من يناسبها وتمكن دعوته الآن، ولم يُبلَّغ عنها أخصائيها */
export async function jobsWithFit(scope: Prisma.JobWhereInput, minPeople: number, now: Date) {
  const jobs = await db.job.findMany({
    where: {
      AND: [scope, invitableJob()],
      publishedAt: { gt: new Date(now.getTime() - MATCH_WINDOW_MINUTES * 60_000) },
      automations: { none: { ruleKey: "talent_match", status: { in: ["DONE", "DISMISSED"] } } },
    },
    select: fitSelect,
  });
  const gap = new Date(now.getTime() - INVITE_GAP_DAYS * 86_400_000);
  const found: { id: string; count: number }[] = [];
  for (const job of jobs) {
    const { size } = await findFit(job, now, { talentInvites: { none: { OR: [{ jobId: job.id }, { createdAt: { gt: gap } }] } } });
    if (size >= minPeople) found.push({ id: job.id, count: size });
  }
  return found;
}
