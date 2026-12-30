import crypto from "node:crypto";

import { afterCommit, exec, many, newId, now, one } from "@/server/db";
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
  active: boolean;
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

export async function listWebhooks(userId: string, workspaceId: string) {
  await requireAdmin(userId, workspaceId);
  const rows = await many<WebhookRow>(
    "select * from projectflow.webhooks where workspace_id = $1 order by created_at desc",
    [workspaceId],
  );
  // The secret is shown once, when the webhook is created.
  return rows.map(({ secret: _s, ...row }) => {
    void _s;
    return row;
  });
}

export async function createWebhook(
  userId: string,
  workspaceId: string,
  input: { url?: unknown; kind?: unknown },
) {
  await requireAdmin(userId, workspaceId);
  const kind = (input.kind ?? "json") as WebhookKind;
  if (kind !== "json" && kind !== "ntfy") throw badRequest("Pick json or ntfy.");
  const id = newId();
  const secret = crypto.randomBytes(24).toString("base64url");
  await exec(
    "insert into projectflow.webhooks (id, workspace_id, url, kind, secret, created_by, created_at) values ($1, $2, $3, $4, $5, $6, $7)",
    [id, workspaceId, cleanUrl(input.url), kind, secret, userId, now()],
  );
  return { id, secret };
}

export async function deleteWebhook(userId: string, webhookId: string) {
  const row = await one<{ workspace_id: string }>(
    "select workspace_id from projectflow.webhooks where id = $1",
    [webhookId],
  );
  if (!row) throw notFound();
  await requireAdmin(userId, row.workspace_id);
  await exec("delete from projectflow.webhooks where id = $1", [webhookId]);
}

export interface WebhookEvent {
  workspaceId: string;
  type: "issue.created" | "issue.updated" | "issue.deleted" | "comment.created";
  /** One line a person can read, used by ntfy. */
  summary: string;
  data: Record<string, unknown>;
}

/** Fire and forget: deliveries never slow down or fail the request. */
export async function emitWebhook(event: WebhookEvent) {
  const hooks = await many<WebhookRow>(
    "select * from projectflow.webhooks where workspace_id = $1 and active",
    [event.workspaceId],
  );
  if (hooks.length === 0 || process.env.NODE_ENV === "test") return;
  afterCommit(() => {
    for (const hook of hooks) void deliver(hook, event);
  });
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
    await exec("update projectflow.webhooks set last_status = $1 where id = $2", [
      `${now()} ${status}`,
      hook.id,
    ]);
  } catch {
    // the webhook may have been deleted meanwhile
  }
}
