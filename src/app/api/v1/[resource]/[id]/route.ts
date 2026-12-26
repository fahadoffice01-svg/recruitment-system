import { serveApi } from "@/lib/api";

export async function GET(request: Request, { params }: RouteContext<"/api/v1/[resource]/[id]">) {
  const { resource, id } = await params;
  return serveApi(request, resource, id);
}
