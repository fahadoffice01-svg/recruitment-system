import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/dal";
import { jobChoices } from "@/lib/job-admin";

/** اقتراحات حقل اختيار الوظيفة أثناء الكتابة، لمن يرى الوظائف وضمن نطاقه. الفحص في job-admin.ts */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const params = req.nextUrl.searchParams;
  const choices = await jobChoices(user, {
    q: (params.get("q") ?? "").trim().slice(0, 100),
    invitable: params.get("only") === "invitable",
    exclude: params.get("exclude") ?? undefined,
    limit: Math.min(Math.max(Math.trunc(Number(params.get("limit"))) || 0, 20), 500),
    locale: params.get("locale") === "en" ? "en" : "ar",
  });
  if (!choices) return new Response("Not found", { status: 404 });
  return Response.json(choices, { headers: { "Cache-Control": "no-store" } });
}
