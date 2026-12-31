import { getCurrentUser } from "@/lib/dal";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { seesApplication } from "@/lib/pipeline";
import { getObjectStream } from "@/lib/storage";

/** تنزيل مستند المتقدم: لصاحبه ولمن يطّلع على مرشحي الشركة فقط، لا للمقيّمين. كل تنزيل من الفريق يُسجل */
export async function GET(_req: Request, { params }: RouteContext<"/api/documents/[id]">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  const document = await db.applicationRequirement.findUnique({
    where: { id },
    select: { storageKey: true, fileName: true, mimeType: true, applicationId: true, requirementId: true, application: { select: { profile: { select: { userId: true } } } } },
  });
  const isOwner = document?.application.profile.userId === user.id;
  if (!document?.storageKey || !(isOwner || (await seesApplication(user, document.applicationId)))) return new Response("Not found", { status: 404 });

  const stream = await getObjectStream(document.storageKey);
  if (!stream) return new Response("Not found", { status: 404 });
  if (!isOwner) {
    await logActivity({ actorId: user.id, action: "document.viewed", entityType: "Application", entityId: document.applicationId, metadata: { requirementId: document.requirementId } });
  }

  return new Response(stream, {
    headers: {
      "Content-Type": document.mimeType ?? "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(document.fileName ?? "document")}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
