import type { NextRequest } from "next/server";

import { userFromApiKey } from "@/server/apikeys";
import { handleRpc } from "@/server/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * MCP over HTTP (stateless JSON responses). Authenticate with a personal API
 * key: `Authorization: Bearer pf_…`.
 */
export async function POST(request: NextRequest) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const user = bearer ? await userFromApiKey(bearer) : null;
  if (!user) {
    return Response.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Send a ProjectFlow API key as a Bearer token." },
      },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400 },
    );
  }

  const messages = Array.isArray(payload) ? payload : [payload];
  // One at a time, in order: a batch may create an issue and then change it.
  const replies = [];
  for (const m of messages) {
    const reply = await handleRpc(user, (m ?? {}) as Parameters<typeof handleRpc>[1]);
    if (reply !== null) replies.push(reply);
  }

  if (replies.length === 0) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(payload) ? replies : replies[0], {
    headers: { "Cache-Control": "no-store" },
  });
}

export function GET() {
  return new Response("This MCP server answers POST requests only.", {
    status: 405,
    headers: { Allow: "POST" },
  });
}
