import { db } from "@/lib/db";
import { logoContentType, readLogo } from "@/lib/logo";

/** شعار شركة: عام لأنه يظهر في الإعلان. لا يخدم إلا ملفًا مسجلًا شعارًا لشركة */
export async function GET(_req: Request, { params }: RouteContext<"/api/logos/[file]">) {
  const { file } = await params;
  const company = await db.company.findUnique({ where: { logo: file }, select: { id: true } });
  const stream = company && (await readLogo(file).catch(() => null));
  if (!stream) return new Response("Not found", { status: 404 });
  return new Response(stream, {
    headers: { "Content-Type": logoContentType(file), "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
  });
}
