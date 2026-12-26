import { serveApi } from "@/lib/api";

/** واجهة الربط: قوائم للقراءة فقط بمفتاح. الدليل في docs/API.md */
export async function GET(request: Request, { params }: RouteContext<"/api/v1/[resource]">) {
  return serveApi(request, (await params).resource);
}
