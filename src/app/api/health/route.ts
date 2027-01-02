import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { loadChecks } from "@/lib/system";

/**
 * فحص صحة التطبيق وقاعدة البيانات، يستخدمه Docker.
 * ومع ?all للمراقبة الخارجية: 503 أيضًا إن توقفت المهام التلقائية أو تعثر البريد أو تأخر النسخ الاحتياطي أو الصيانة
 */
export async function GET(request: NextRequest) {
  try {
    await db.$queryRaw`SELECT 1`;
    if (!request.nextUrl.searchParams.has("all")) return Response.json({ status: "ok", database: "ok" });
    const checks = Object.entries(await loadChecks()).map(([key, { state }]) => [key, state] as const);
    const bad = checks.some(([, state]) => state === "bad");
    return Response.json({ status: bad ? "error" : "ok", database: "ok", ...Object.fromEntries(checks) }, { status: bad ? 503 : 200 });
  } catch {
    return Response.json(
      { status: "error", database: "unreachable" },
      { status: 503 },
    );
  }
}
