import "server-only";
import { db } from "@/lib/db";
import { buildIcs } from "@/lib/ics";

/** ملف التقويم لمقابلة، بعنوان يناسب المتقدم أو فريق التوظيف */
export async function interviewIcs(interviewId: string, forCandidate: boolean, removed?: { start: string; durationMinutes: number }) {
  const interview = await db.interview.findUnique({
    where: { id: interviewId },
    include: {
      interviewers: { select: { userId: true } },
      application: {
        select: {
          profile: { select: { userId: true, user: { select: { name: true, email: true } } } },
          job: { select: { titleAr: true, titleEn: true } },
        },
      },
    },
  });
  if (!interview) return null;

  const company = process.env.COMPANY_NAME || "Recruitment";
  const job = interview.application.job;
  const candidate = interview.application.profile.user;
  const title = forCandidate
    ? `${company}: ${job.titleEn} / ${job.titleAr}`
    : `${candidate.name ?? candidate.email}: ${job.titleEn}`;

  const cancelled = !!removed || interview.status === "CANCELLED";
  const ics = buildIcs({
    uid: `${interview.id}@recruitment`,
    // من أُزيل لا يصله الموعد الجديد ولا رابط الاجتماع
    start: removed ? new Date(removed.start) : interview.scheduledAt,
    durationMinutes: removed?.durationMinutes ?? interview.durationMinutes,
    title,
    location: removed ? "" : (interview.meetingUrl ?? interview.location ?? ""),
    description: removed ? "" : (interview.meetingUrl ?? ""),
    cancelled,
    updatedAt: interview.updatedAt,
  });
  return {
    ics,
    candidateUserId: interview.application.profile.userId,
    interviewerIds: interview.interviewers.map((i) => i.userId),
    cancelled,
  };
}
