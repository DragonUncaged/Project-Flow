import type { NextRequest } from "next/server";

import { backupName, exportDatabase } from "@/server/backup";
import { userFromRequest } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Instance admins can download a consistent copy of the whole database. */
export async function GET(request: NextRequest) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Please sign in." }, { status: 401 });
  if (!user.is_instance_admin) {
    return Response.json({ error: "Instance admins only." }, { status: 403 });
  }

  return new Response(new Uint8Array(await exportDatabase()), {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${backupName("download")}"`,
      "Cache-Control": "no-store",
    },
  });
}
