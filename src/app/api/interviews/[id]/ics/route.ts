import { getCurrentUser } from "@/lib/dal";
import { editsApplication } from "@/lib/pipeline";
import { interviewIcs } from "@/lib/interview-ics";

/** ملف تقويم للمقابلة: لفريق التوظيف، والمقيّمين المسندين، وصاحب الطلب */
export async function GET(_req: Request, { params }: RouteContext<"/api/interviews/[id]/ics">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  // نحدد صاحب الطلب أولًا ثم نبني الملف بالعنوان المناسب له
  const probe = await interviewIcs(id, false);
  if (!probe) return new Response("Not found", { status: 404 });
  const isCandidate = probe.candidateUserId === user.id;
  const allowed = isCandidate || probe.interviewerIds.includes(user.id) || (await editsApplication(user, probe.applicationId));
  if (!allowed) return new Response("Not found", { status: 404 });

  const result = isCandidate ? await interviewIcs(id, true) : probe;
  return new Response(result!.ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="interview-${id}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
