import type { NextRequest } from "next/server";
import { getPathname } from "@/i18n/navigation";
import { logActivity } from "@/lib/activity";
import { getCurrentUser } from "@/lib/dal";
import { prepareExport } from "@/lib/data-export";
import { db } from "@/lib/db";
import { zipEntries } from "@/lib/export-file";
import { allowHit } from "@/lib/rate-limit";
import { getObjectStream } from "@/lib/storage";

/** نسخة من بيانات المتقدم الحالي، له وحده. لا يقبل معرّفًا، فلا يمكن طلب بيانات غيره */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const profile = await db.candidateProfile.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (user.role !== "CANDIDATE" || !profile) return new Response("Not found", { status: 404 });

  const locale = req.nextUrl.searchParams.get("locale") === "en" ? "en" : "ar";
  if (!allowHit(`export:${user.id}`, 5, 60 * 60 * 1000)) {
    return new Response(null, { status: 303, headers: { Location: getPathname({ href: "/account/profile?export=limit", locale }), "Cache-Control": "no-store" } });
  }

  const { files, json, html } = await prepareExport(profile.id, locale);
  await logActivity({ actorId: user.id, action: "account.exported", entityType: "User", entityId: user.id });

  // ملف ضاع من التخزين يُذكر في النسخة، وأي خطأ آخر يوقف التنزيل حتى لا تصل نسخة ناقصة كأنها كاملة
  const missing = new Set<string>();
  const stored = files.map(({ name, storageKey }) => ({
    name,
    open: async () => {
      const body = await getObjectStream(storageKey).catch((error: Error) => {
        if (error.name === "NoSuchKey") return null;
        throw error;
      });
      if (!body) missing.add(name);
      return body as AsyncIterable<Uint8Array> | null;
    },
  }));
  const chunks = zipEntries([...stored, { name: "index.html", open: async () => html(missing) }, { name: "data.json", open: async () => json(missing) }]);
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        console.error("[export] failed", profile.id, error);
        controller.error(error);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="my-data-${new Date().toISOString().slice(0, 10)}.zip"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
