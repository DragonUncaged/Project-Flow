import crypto from "node:crypto";

import { getDb, newId, now } from "@/server/db";
import { badRequest, notFound } from "@/server/errors";
import { issueUrl } from "@/server/links";
import { requireAdmin } from "@/server/permissions";

/**
 * Outgoing webhooks. `json` posts a signed JSON body (header
 * `X-ProjectFlow-Signature: sha256=<hmac>` using the webhook's secret);
 * `ntfy` posts a short plain-text line to an ntfy topic URL, which also
 * covers Gotify-style push services that accept plain text; `slack` posts
 * the same line to a Slack incoming-webhook URL.
 */
export type WebhookKind = "json" | "ntfy" | "slack";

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
  if (kind !== "json" && kind !== "ntfy" && kind !== "slack") throw badRequest("Pick json, ntfy or slack.");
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
  /** One line a person can read, used by ntfy and Slack. */
  summary: string;
  /** The project the event happened in. Events in a private project go only to JSON webhooks. */
  projectId?: string;
  /** The issue, so Slack and ntfy lines can link to it. */
  issueId?: string;
  data: Record<string, unknown>;
}

/** Fire and forget: deliveries never slow down or fail the request. */
export function emitWebhook(event: WebhookEvent) {
  const hooks = getDb()
    .prepare("select * from webhooks where workspace_id = ? and active = 1")
    .all(event.workspaceId) as WebhookRow[];
  if (hooks.length === 0) return;
  const targets = hooks.filter((hook) => hook.kind === "json" || !isPrivate(event.projectId));
  if (process.env.NODE_ENV === "test") {
    lastTargets = targets.map((h) => h.id);
    return;
  }
  for (const hook of targets) void deliver(hook, event);
}

/** For tests: which webhooks the last event would have gone to. */
export let lastTargets: string[] = [];

function isPrivate(projectId: string | undefined) {
  if (!projectId) return false;
  const row = getDb().prepare("select visibility from projects where id = ?").get(projectId) as
    | { visibility: string }
    | undefined;
  return row?.visibility === "private";
}

export function webhookPayload(event: WebhookEvent) {
  return JSON.stringify({ type: event.type, sent_at: now(), data: event.data });
}

/** Slack mrkdwn: escape &, <, > and link the issue when there's a URL. */
export function slackLine(event: WebhookEvent) {
  const text = slackEscape(event.summary);
  const url = event.issueId ? issueUrl(event.issueId) : null;
  return url ? `${text} <${url}|Open>` : text;
}

export const slackEscape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function sign(secret: string, body: string) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
}

async function deliver(hook: WebhookRow, event: WebhookEvent) {
  let status: string;
  try {
    const response =
      hook.kind === "slack"
        ? await fetch(hook.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: slackLine(event) }),
            signal: AbortSignal.timeout(5000),
          })
        : hook.kind === "ntfy"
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
