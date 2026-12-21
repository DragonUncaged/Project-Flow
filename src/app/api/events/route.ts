import type { NextRequest } from "next/server";

import { bus, type LiveEvent } from "@/server/events";
import { isMember } from "@/server/permissions";
import { userFromRequest } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-Sent Events: one stream per browser tab. Each change is forwarded
 * only to users who are members of the workspace it happened in, and carries
 * just the topic names, never row data; the browser refetches through the
 * normal, permission-checked API.
 */
export function GET(request: NextRequest) {
  const user = userFromRequest(request);
  if (!user) return new Response("Unauthorized", { status: 401 });

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      const onChange = (event: LiveEvent) => {
        if (!isMember(user.id, event.workspaceId)) return;
        send(`data: ${JSON.stringify({ topics: event.topics })}\n\n`);
      };

      // Comments keep proxies from closing an idle stream.
      const ping = setInterval(() => send(": ping\n\n"), 25_000);

      cleanup = () => {
        clearInterval(ping);
        bus().off("change", onChange);
      };

      bus().on("change", onChange);
      request.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
      send("retry: 3000\n\n");
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
