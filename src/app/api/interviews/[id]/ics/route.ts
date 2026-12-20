import { getCurrentUser } from "@/lib/dal";
import { db } from "@/lib/db";
import { canEditJobs } from "@/lib/roles";
import { buildIcs } from "@/lib/ics";

/** ملف تقويم للمقابلة: لفريق التوظيف، والمقيّمين المسندين، وصاحب الطلب */
export async function GET(_req: Request, { params }: RouteContext<"/api/interviews/[id]/ics">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  const interview = await db.interview.findUnique({
    where: { id },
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
  if (!interview) return new Response("Not found", { status: 404 });

  const isCandidate = interview.application.profile.userId === user.id;
  const isInterviewer = interview.interviewers.some((i) => i.userId === user.id);
  if (!isCandidate && !isInterviewer && !canEditJobs(user.role)) return new Response("Not found", { status: 404 });

  const company = process.env.COMPANY_NAME || "Recruitment";
  const job = interview.application.job;
  const candidate = interview.application.profile.user;
  const title = isCandidate
    ? `${company}: ${job.titleEn} / ${job.titleAr}`
    : `${candidate.name ?? candidate.email}: ${job.titleEn}`;

  const ics = buildIcs({
    uid: `${interview.id}@recruitment`,
    start: interview.scheduledAt,
    durationMinutes: interview.durationMinutes,
    title,
    location: interview.meetingUrl ?? interview.location ?? "",
    description: interview.meetingUrl ?? "",
    cancelled: interview.status === "CANCELLED",
    updatedAt: interview.updatedAt,
  });

  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="interview-${interview.id}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
