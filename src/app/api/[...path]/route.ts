import type { NextRequest } from "next/server";

import { handle } from "@/server/router";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ path: string[] }> };

async function serve(request: NextRequest, { params }: Params) {
  const { path } = await params;
  return await handle(request, path);
}

export { serve as GET, serve as POST, serve as PATCH, serve as DELETE };
