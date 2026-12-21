import fs from "node:fs";
import type { NextRequest } from "next/server";

import { createBackup } from "@/server/backup";
import { userFromRequest } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Instance admins can download a consistent copy of the whole database. */
export async function GET(request: NextRequest) {
  const user = userFromRequest(request);
  if (!user) return Response.json({ error: "Please sign in." }, { status: 401 });
  if (!user.is_instance_admin) {
    return Response.json({ error: "Instance admins only." }, { status: 403 });
  }

  const file = await createBackup("download");
  const data = fs.readFileSync(file);
  return new Response(data, {
    headers: {
      "Content-Type": "application/vnd.sqlite3",
      "Content-Disposition": `attachment; filename="${file.split("/").pop()}"`,
      "Cache-Control": "no-store",
    },
  });
}
