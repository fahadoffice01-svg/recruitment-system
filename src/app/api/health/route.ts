import { db } from "@/lib/db";

// فحص صحة التطبيق وقاعدة البيانات، يستخدمه Docker
export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return Response.json({ status: "ok", database: "ok" });
  } catch {
    return Response.json(
      { status: "error", database: "unreachable" },
      { status: 503 },
    );
  }
}
