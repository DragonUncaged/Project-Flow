import type { NextRequest } from "next/server";

import { bus, type LiveEvent } from "@/server/events";
import { getDb } from "@/server/db";
import { canSeeProject, isMember } from "@/server/permissions";
import { userFromRequest } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-Sent Events: one stream per browser tab. Each change is forwarded
 * only to users who are members of the workspace it happened in, and carries
 * just the topic names, never row data; the browser refetches through the
 * normal, permission-checked API.
 */
/** Projects an event touches: its projectId plus any named in its topics. */
function projectsOf(event: LiveEvent): string[] {
  const ids = new Set<string>();
  if (event.projectId) ids.add(event.projectId);
  const issueProject = getDb().prepare("select project_id from issues where id = ?");
  for (const topic of event.topics) {
    const [kind, id] = topic.split(":");
    if (kind === "project") ids.add(id);
    if (kind === "issue" || kind === "comments") {
      const row = issueProject.get(id) as { project_id: string } | undefined;
      if (row) ids.add(row.project_id);
    }
  }
  return [...ids];
}

/**
 * The topics of an event this user may hear about, or none. Events inside a
 * private project go only to people who can see it, and inbox pings only to
 * their owner.
 */
function topicsFor(userId: string, event: LiveEvent): string[] {
  if (!isMember(userId, event.workspaceId)) return [];
  if (projectsOf(event).some((id) => !canSeeProject(userId, id))) return [];
  return event.topics.filter((t) => !t.startsWith("inbox:") || t === `inbox:${userId}`);
}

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
        const topics = topicsFor(user.id, event);
        if (topics.length === 0) return;
        send(`data: ${JSON.stringify({ topics })}\n\n`);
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
