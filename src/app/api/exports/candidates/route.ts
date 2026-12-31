import type { NextRequest } from "next/server";
import { getPathname } from "@/i18n/navigation";
import { candidateFilter, filterEntries } from "@/lib/candidate-filter";
import { getCurrentUser } from "@/lib/dal";
import { exportCandidates, xlsxResponse } from "@/lib/list-export";

/** قائمة المرشحين بالتصفية الحالية، لمن له صلاحية التصدير وضمن نطاقه. الفحص والتسجيل في list-export.ts */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const params = req.nextUrl.searchParams;
  const locale = params.get("locale") === "en" ? "en" : "ar";
  const filter = candidateFilter((key) => params.get(key));
  const entries = await exportCandidates(user, filter, params.get("contact") === "on", locale);
  if (!entries) return new Response("Not found", { status: 404 });
  if (entries === "limit" || entries === "broad") {
    const back = new URLSearchParams([...filterEntries(filter), ["export", entries]]);
    return new Response(null, { status: 303, headers: { Location: getPathname({ href: `/dashboard/candidates?${back}`, locale }), "Cache-Control": "no-store" } });
  }
  return xlsxResponse("candidates", entries);
}
