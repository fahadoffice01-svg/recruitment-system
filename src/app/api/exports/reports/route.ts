import type { NextRequest } from "next/server";
import { getPathname } from "@/i18n/navigation";
import { getCurrentUser } from "@/lib/dal";
import { exportReport, xlsxResponse } from "@/lib/list-export";
import { periodOf } from "@/lib/reports";

/** أرقام صفحة التقارير للفترة والشركة المختارتين */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const params = req.nextUrl.searchParams;
  const locale = params.get("locale") === "en" ? "en" : "ar";
  const period = periodOf(params.get("period"));
  const company = params.get("company");
  const entries = await exportReport(user, period, company, locale);
  if (!entries) return new Response("Not found", { status: 404 });
  if (entries === "limit") {
    const back = new URLSearchParams({ period, ...(company ? { company } : {}), export: "limit" });
    return new Response(null, { status: 303, headers: { Location: getPathname({ href: `/dashboard/reports?${back}`, locale }), "Cache-Control": "no-store" } });
  }
  return xlsxResponse("report", entries);
}
