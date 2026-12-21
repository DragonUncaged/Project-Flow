import crypto from "node:crypto";

import { getDb, newId, now } from "@/server/db";
import { badRequest, notFound } from "@/server/errors";
import { requireAdmin } from "@/server/permissions";

/**
 * Outgoing webhooks. `json` posts a signed JSON body (header
 * `X-ProjectFlow-Signature: sha256=<hmac>` using the webhook's secret);
 * `ntfy` posts a short plain-text line to an ntfy topic URL, which also
 * covers Gotify-style push services that accept plain text.
 */
export type WebhookKind = "json" | "ntfy";

export interface WebhookRow {
  id: string;
  workspace_id: string;
  url: string;
  kind: WebhookKind;
  secret: string;
  active: number;
  created_by: string;
  created_at: string;
  last_status: string | null;
}

function cleanUrl(value: unknown) {
  const text = String(value ?? "").trim();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw badRequest("Enter a full URL, starting with https://");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw badRequest("Webhook URLs must use http or https.");
  }
  return url.toString();
}

export function listWebhooks(userId: string, workspaceId: string) {
  requireAdmin(userId, workspaceId);
  const rows = getDb()
    .prepare("select * from webhooks where workspace_id = ? order by created_at desc")
    .all(workspaceId) as WebhookRow[];
  // The secret is shown once, when the webhook is created.
  return rows.map(({ secret: _s, ...row }) => {
    void _s;
    return { ...row, active: Boolean(row.active) };
  });
}

export function createWebhook(
  userId: string,
  workspaceId: string,
  input: { url?: unknown; kind?: unknown },
) {
  requireAdmin(userId, workspaceId);
  const kind = (input.kind ?? "json") as WebhookKind;
  if (kind !== "json" && kind !== "ntfy") throw badRequest("Pick json or ntfy.");
  const id = newId();
  const secret = crypto.randomBytes(24).toString("base64url");
  getDb()
    .prepare(
      "insert into webhooks (id, workspace_id, url, kind, secret, created_by, created_at) values (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(id, workspaceId, cleanUrl(input.url), kind, secret, userId, now());
  return { id, secret };
}

export function deleteWebhook(userId: string, webhookId: string) {
  const row = getDb().prepare("select workspace_id from webhooks where id = ?").get(webhookId) as
    | { workspace_id: string }
    | undefined;
  if (!row) throw notFound();
  requireAdmin(userId, row.workspace_id);
  getDb().prepare("delete from webhooks where id = ?").run(webhookId);
}

export interface WebhookEvent {
  workspaceId: string;
  type: "issue.created" | "issue.updated" | "issue.deleted" | "comment.created";
  /** One line a person can read, used by ntfy. */
  summary: string;
  data: Record<string, unknown>;
}

/** Fire and forget: deliveries never slow down or fail the request. */
export function emitWebhook(event: WebhookEvent) {
  const hooks = getDb()
    .prepare("select * from webhooks where workspace_id = ? and active = 1")
    .all(event.workspaceId) as WebhookRow[];
  if (hooks.length === 0 || process.env.NODE_ENV === "test") return;
  for (const hook of hooks) void deliver(hook, event);
}

export function webhookPayload(event: WebhookEvent) {
  return JSON.stringify({ type: event.type, sent_at: now(), data: event.data });
}

export function sign(secret: string, body: string) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
}

async function deliver(hook: WebhookRow, event: WebhookEvent) {
  let status: string;
  try {
    const response =
      hook.kind === "ntfy"
        ? await fetch(hook.url, {
            method: "POST",
            headers: { Title: "ProjectFlow", Tags: event.type.replace(".", "_") },
            body: event.summary,
            signal: AbortSignal.timeout(5000),
          })
        : await (async () => {
            const body = webhookPayload(event);
            return fetch(hook.url, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-ProjectFlow-Event": event.type,
                "X-ProjectFlow-Signature": sign(hook.secret, body),
              },
              body,
              signal: AbortSignal.timeout(5000),
            });
          })();
    status = `${response.status}`;
  } catch (error) {
    status = `error: ${(error as Error).message}`.slice(0, 200);
  }
  try {
    getDb()
      .prepare("update webhooks set last_status = ? where id = ?")
      .run(`${now()} ${status}`, hook.id);
  } catch {
    // the webhook may have been deleted meanwhile
  }
}
