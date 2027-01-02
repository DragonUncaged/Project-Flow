import type { NextRequest } from "next/server";

import { handleMessageAction } from "@/server/slack";

import { isSlackResponseUrl, readSlackRequest } from "../shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function payloadOf(form: URLSearchParams): Record<string, unknown> {
  try {
    return JSON.parse(form.get("payload") ?? "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Shortcuts and other interactive requests. The "Create issue" message
 * shortcut is answered through the response URL Slack sends with it.
 */
export async function POST(request: NextRequest) {
  const verified = await readSlackRequest(request, (form) => {
    const team = payloadOf(form).team as { id?: string } | undefined;
    return team?.id ?? null;
  });
  if (verified instanceof Response) return verified;
  const payload = payloadOf(verified.form);
  if (payload.type !== "message_action") return new Response(null, { status: 200 });

  const reply = await handleMessageAction(verified.conn, payload as Parameters<typeof handleMessageAction>[1]);
  if (isSlackResponseUrl(payload.response_url)) {
    await fetch(payload.response_url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reply),
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
  }
  return new Response(null, { status: 200 });
}
