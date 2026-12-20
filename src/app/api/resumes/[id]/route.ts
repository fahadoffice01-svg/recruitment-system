import { getCurrentUser } from "@/lib/dal";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { canEditJobs } from "@/lib/roles";
import { getObjectStream } from "@/lib/storage";
import { interviewerCanSeeResume } from "@/lib/pipeline";

/**
 * تنزيل السيرة الذاتية عبر التطبيق فقط: لصاحبها أو لفريق التوظيف
 * أو للمقيّم المسند إلى مقابلة في طلب يحمل هذه السيرة.
 * كل عرض من الفريق يُسجل في سجل النشاط.
 */
export async function GET(_req: Request, { params }: RouteContext<"/api/resumes/[id]">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  const resume = await db.resume.findUnique({
    where: { id },
    include: { profile: { select: { userId: true } } },
  });
  if (!resume) return new Response("Not found", { status: 404 });

  const isOwner = resume.profile.userId === user.id;
  const allowed =
    isOwner ||
    canEditJobs(user.role) ||
    (user.role === "INTERVIEWER" && (await interviewerCanSeeResume(user.id, resume.id)));
  if (!allowed) return new Response("Not found", { status: 404 });

  const stream = await getObjectStream(resume.storageKey);
  if (!stream) return new Response("Not found", { status: 404 });

  if (!isOwner) {
    await logActivity({ actorId: user.id, action: "resume.viewed", entityType: "Resume", entityId: resume.id });
  }

  return new Response(stream, {
    headers: {
      "Content-Type": resume.mimeType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(resume.fileName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
