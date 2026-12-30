import { serveScim } from "@/lib/scim";

/** مزامنة الموظفين مع جهة الهوية (SCIM 2.0). الدليل في docs/SCIM.md */
async function handle(request: Request, { params }: RouteContext<"/api/scim/v2/[...path]">) {
  return serveScim(request, (await params).path);
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
