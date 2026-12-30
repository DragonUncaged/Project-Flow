import type { NextRequest } from "next/server";

import { bus, type LiveEvent } from "@/server/events";
import { many } from "@/server/db";
import { membersWhoCanSee } from "@/server/permissions";
import { userFromRequest } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-Sent Events: one stream per browser tab. Each change is forwarded
 * only to users who are members of the workspace it happened in, and carries
 * just the topic names, never row data; the browser refetches through the
 * normal, permission-checked API.
 */

/** The people who may hear about an event: members who can see every project it touches. */
async function audienceOf(event: LiveEvent): Promise<Set<string>> {
  const projects = new Set<string>();
  const issues = new Set<string>();
  if (event.projectId) projects.add(event.projectId);
  for (const topic of event.topics) {
    const [kind, id] = topic.split(":");
    if (kind === "project") projects.add(id);
    if (kind === "issue" || kind === "comments") issues.add(id);
  }
  if (issues.size > 0) {
    const rows = await many<{ project_id: string }>(
      "select distinct project_id from projectflow.issues where id = any($1::text[])",
      [[...issues]],
    );
    for (const row of rows) projects.add(row.project_id);
  }
  return membersWhoCanSee(event.workspaceId, [...projects]);
}

/** Every open tab hears the same event object, so its audience is looked up once. */
const audiences = new WeakMap<LiveEvent, Promise<Set<string>>>();

/**
 * The topics of an event this user may hear about, or none. Events inside a
 * private project go only to people who can see it, and inbox pings only to
 * their owner.
 */
async function topicsFor(userId: string, event: LiveEvent): Promise<string[]> {
  let audience = audiences.get(event);
  if (!audience) audiences.set(event, (audience = audienceOf(event)));
  if (!(await audience).has(userId)) return [];
  return event.topics.filter((t) => !t.startsWith("inbox:") || t === `inbox:${userId}`);
}

export async function GET(request: NextRequest) {
  const user = await userFromRequest(request);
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
        topicsFor(user.id, event)
          .then((topics) => {
            if (topics.length > 0) send(`data: ${JSON.stringify({ topics })}\n\n`);
          })
          .catch((error) => console.error("[events]", (error as Error).message));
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
