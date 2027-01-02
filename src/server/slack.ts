import crypto from "node:crypto";

import { getDb, now } from "@/server/db";
import { HttpError, badRequest, notFound } from "@/server/errors";
import * as issues from "@/server/issues";
import { appUrl, issueUrl } from "@/server/links";
import type { UserRow } from "@/server/mappers";
import { canWrite, requireAdmin, visibleProjectIds, workspaceRole } from "@/server/permissions";
import { slackEscape } from "@/server/webhooks";

/**
 * Slack app: each workspace can connect one Slack workspace ("team"). People
 * file issues with the `/projectflow` command or the "Create issue" action on
 * any message. Every request from Slack is checked against the app's signing
 * secret, and the Slack user must be linked to a ProjectFlow member who can
 * write to the project; the issue is created as them, with their permissions.
 */

export interface SlackConnection {
  workspace_id: string;
  team_id: string | null;
  team_name: string | null;
  signing_secret: string;
  bot_token: string | null;
  default_project_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** A Slack reply. `ephemeral` is shown only to the person who asked. */
export interface SlackReply {
  response_type: "ephemeral" | "in_channel";
  text: string;
}

const ephemeral = (text: string): SlackReply => ({ response_type: "ephemeral", text });

// ---------------------------------------------------------------------------
// Settings (workspace admins)
// ---------------------------------------------------------------------------
function connectionOf(workspaceId: string) {
  return getDb().prepare("select * from slack_connections where workspace_id = ?").get(workspaceId) as
    | SlackConnection
    | undefined;
}

/** What the settings page shows. Secrets are never sent back. */
export function getSlackSettings(userId: string, workspaceId: string) {
  requireAdmin(userId, workspaceId);
  const row = connectionOf(workspaceId);
  const base = appUrl();
  return {
    connected: Boolean(row),
    team_id: row?.team_id ?? null,
    team_name: row?.team_name ?? null,
    has_bot_token: Boolean(row?.bot_token),
    default_project_id: row?.default_project_id ?? null,
    app_url: base,
    manifest: slackManifest(base),
  };
}

export function saveSlackSettings(
  userId: string,
  workspaceId: string,
  input: { signing_secret?: unknown; bot_token?: unknown; default_project_id?: unknown; team_id?: unknown },
) {
  requireAdmin(userId, workspaceId);
  const db = getDb();
  const existing = connectionOf(workspaceId);
  const secretInput = String(input.signing_secret ?? "").trim();
  const signingSecret = secretInput || existing?.signing_secret;
  if (!signingSecret || !/^[0-9a-f]{16,128}$/i.test(signingSecret)) {
    throw badRequest("Paste the app's Signing Secret from Slack (Basic Information → App Credentials).");
  }
  let botToken = existing?.bot_token ?? null;
  if (input.bot_token !== undefined) {
    const token = String(input.bot_token ?? "").trim();
    if (token && !token.startsWith("xoxb-")) throw badRequest("The bot token starts with xoxb-.");
    botToken = token || null;
  }
  let defaultProject = existing?.default_project_id ?? null;
  if (input.default_project_id !== undefined) {
    defaultProject = input.default_project_id ? String(input.default_project_id) : null;
    if (defaultProject) {
      const ok = db
        .prepare("select 1 from projects where id = ? and workspace_id = ? and status = 'active'")
        .get(defaultProject, workspaceId);
      if (!ok) throw badRequest("Pick a project in this workspace.");
    }
  }
  // A changed secret means a different Slack app, so the team is learned again.
  const teamId =
    input.team_id !== undefined
      ? String(input.team_id || "") || null
      : secretInput && secretInput !== existing?.signing_secret
        ? null
        : (existing?.team_id ?? null);
  if (teamId) {
    const other = db
      .prepare("select 1 from slack_connections where team_id = ? and workspace_id <> ?")
      .get(teamId, workspaceId);
    if (other) throw badRequest("That Slack workspace is already connected to another ProjectFlow workspace.");
  }
  const ts = now();
  db.prepare(
    `insert into slack_connections (workspace_id, team_id, team_name, signing_secret, bot_token, default_project_id, created_by, created_at, updated_at)
     values (@workspace_id, @team_id, @team_name, @signing_secret, @bot_token, @default_project_id, @user, @ts, @ts)
     on conflict (workspace_id) do update set team_id = @team_id, team_name = @team_name, signing_secret = @signing_secret,
       bot_token = @bot_token, default_project_id = @default_project_id, updated_at = @ts`,
  ).run({
    workspace_id: workspaceId,
    team_id: teamId,
    team_name: teamId ? (existing?.team_name ?? null) : null,
    signing_secret: signingSecret,
    bot_token: botToken,
    default_project_id: defaultProject,
    user: userId,
    ts,
  });
  return getSlackSettings(userId, workspaceId);
}

export function disconnectSlack(userId: string, workspaceId: string) {
  requireAdmin(userId, workspaceId);
  const row = connectionOf(workspaceId);
  if (!row) throw notFound();
  const db = getDb();
  db.transaction(() => {
    if (row.team_id) {
      db.prepare("delete from slack_user_links where team_id = ?").run(row.team_id);
      db.prepare("delete from slack_link_codes where team_id = ?").run(row.team_id);
    }
    db.prepare("delete from slack_connections where workspace_id = ?").run(workspaceId);
  })();
}

/** A Slack app manifest with this server's URLs filled in, to paste into "Create an app → From a manifest". */
export function slackManifest(base: string | null) {
  const origin = base ?? "https://YOUR-PROJECTFLOW-ADDRESS";
  return {
    display_information: {
      name: "ProjectFlow",
      description: "File and find ProjectFlow issues from Slack",
      background_color: "#1f2937",
    },
    features: {
      bot_user: { display_name: "ProjectFlow", always_online: false },
      slash_commands: [
        {
          command: "/projectflow",
          url: `${origin}/api/slack/commands`,
          description: "Create an issue: /projectflow [KEY] title",
          usage_hint: "[KEY] title | help | projects | link",
          should_escape: false,
        },
      ],
      shortcuts: [
        {
          name: "Create issue",
          type: "message",
          callback_id: "projectflow_create_issue",
          description: "Turn this message into a ProjectFlow issue",
        },
      ],
    },
    oauth_config: { scopes: { bot: ["commands", "users:read", "users:read.email", "chat:write"] } },
    settings: {
      interactivity: { is_enabled: true, request_url: `${origin}/api/slack/interactivity` },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}

// ---------------------------------------------------------------------------
// Verifying requests from Slack
// ---------------------------------------------------------------------------
export function slackSignature(secret: string, timestamp: string, body: string) {
  return "v0=" + crypto.createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex");
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Finds the connection whose signing secret produced this request's signature.
 * Requests older than five minutes are refused, so a captured request can't
 * be replayed. The first verified request from a team binds that team.
 */
export function verifySlackRequest(
  headers: { timestamp: string | null; signature: string | null },
  rawBody: string,
  teamId: string | null,
  nowMs = Date.now(),
): SlackConnection {
  const { timestamp, signature } = headers;
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) throw new HttpError(401, "Missing Slack signature.");
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > 60 * 5) throw new HttpError(401, "Slack request is too old.");
  const db = getDb();
  const candidates = db
    .prepare("select * from slack_connections where team_id = ? or team_id is null")
    .all(teamId ?? "") as SlackConnection[];
  // A bound team always wins over unbound connections.
  candidates.sort((a, b) => Number(Boolean(b.team_id)) - Number(Boolean(a.team_id)));
  for (const row of candidates) {
    if (safeEqual(slackSignature(row.signing_secret, timestamp, rawBody), signature)) {
      if (!row.team_id && teamId) {
        db.prepare("update slack_connections set team_id = ?, updated_at = ? where workspace_id = ?").run(
          teamId,
          now(),
          row.workspace_id,
        );
        row.team_id = teamId;
      }
      return row;
    }
  }
  throw new HttpError(401, "Slack signature doesn't match.");
}

// ---------------------------------------------------------------------------
// Who is asking
// ---------------------------------------------------------------------------
type SlackFetch = (method: string, token: string, params: Record<string, string>) => Promise<Record<string, unknown>>;

/** Calls the Slack Web API. Tests replace it. */
export let slackApi: SlackFetch = async (method, token, params) => {
  const response = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(2500),
  });
  return (await response.json()) as Record<string, unknown>;
};
export function setSlackApi(fn: SlackFetch) {
  slackApi = fn;
}

function linkedUser(teamId: string, slackUserId: string): UserRow | null {
  return (
    (getDb()
      .prepare(
        `select u.* from slack_user_links l join users u on u.id = l.user_id
         where l.team_id = ? and l.slack_user_id = ?`,
      )
      .get(teamId, slackUserId) as UserRow | undefined) ?? null
  );
}

/**
 * The ProjectFlow user behind a Slack user: an existing link, or (with a bot
 * token) the workspace member whose email matches their Slack profile.
 */
async function resolveUser(conn: SlackConnection, slackUserId: string): Promise<UserRow | null> {
  if (!conn.team_id) return null;
  const linked = linkedUser(conn.team_id, slackUserId);
  if (linked && workspaceRole(linked.id, conn.workspace_id)) return linked;
  if (!conn.bot_token) return null;
  try {
    const info = await slackApi("users.info", conn.bot_token, { user: slackUserId });
    const email = ((info.user as { profile?: { email?: string } } | undefined)?.profile?.email ?? "").toLowerCase();
    if (!info.ok || !email) return null;
    const user = getDb()
      .prepare(
        `select u.* from users u join workspace_members m on m.user_id = u.id
         where m.workspace_id = ? and u.email = ?`,
      )
      .get(conn.workspace_id, email) as UserRow | undefined;
    if (!user) return null;
    getDb()
      .prepare(
        "insert into slack_user_links (team_id, slack_user_id, user_id, created_at) values (?, ?, ?, ?) on conflict do update set user_id = excluded.user_id",
      )
      .run(conn.team_id, slackUserId, user.id, now());
    return user;
  } catch {
    return null;
  }
}

const hashCode = (code: string) => crypto.createHash("sha256").update(code).digest("hex");

/** A one-time link, valid 15 minutes, that ties a Slack user to whoever opens it signed in. */
function linkInstructions(conn: SlackConnection, slackUserId: string, slackUserName: string | null) {
  const base = appUrl();
  if (!conn.team_id) return "This Slack workspace isn't set up yet. Ask a ProjectFlow admin to finish the Slack setup.";
  if (!base) {
    return "I couldn't match your Slack account to a ProjectFlow member. Ask an admin to set APP_URL on the server so I can send you a link to connect your account.";
  }
  const code = crypto.randomBytes(18).toString("base64url");
  getDb()
    .prepare(
      "insert into slack_link_codes (code_hash, team_id, slack_user_id, slack_user_name, expires_at) values (?, ?, ?, ?, ?)",
    )
    .run(hashCode(code), conn.team_id, slackUserId, slackUserName, new Date(Date.now() + 15 * 60_000).toISOString());
  return `First, connect your Slack account to ProjectFlow: <${base}/slack/link?code=${code}|open this link> while signed in (it works once, for 15 minutes). Then run the command again.`;
}

/** What the link page shows before the person confirms. */
export function previewLink(userId: string, code: string) {
  const row = getDb()
    .prepare("select * from slack_link_codes where code_hash = ?")
    .get(hashCode(String(code))) as
    | { team_id: string; slack_user_id: string; slack_user_name: string | null; expires_at: string }
    | undefined;
  if (!row || row.expires_at < now()) throw notFound("This link has expired. Run /projectflow link in Slack for a new one.");
  const conn = getDb().prepare("select * from slack_connections where team_id = ?").get(row.team_id) as
    | SlackConnection
    | undefined;
  if (!conn || !workspaceRole(userId, conn.workspace_id)) {
    throw notFound("This Slack workspace isn't connected to a ProjectFlow workspace you belong to.");
  }
  return { slack_user_name: row.slack_user_name, team_name: conn.team_name, workspace_id: conn.workspace_id };
}

export function confirmLink(userId: string, code: string) {
  const info = previewLink(userId, code);
  const db = getDb();
  const row = db.prepare("select * from slack_link_codes where code_hash = ?").get(hashCode(String(code))) as {
    team_id: string;
    slack_user_id: string;
  };
  db.transaction(() => {
    db.prepare(
      "insert into slack_user_links (team_id, slack_user_id, user_id, created_at) values (?, ?, ?, ?) on conflict do update set user_id = excluded.user_id",
    ).run(row.team_id, row.slack_user_id, userId, now());
    db.prepare("delete from slack_link_codes where code_hash = ?").run(hashCode(String(code)));
  })();
  return { linked: true, ...info };
}

// ---------------------------------------------------------------------------
// Commands and the message action
// ---------------------------------------------------------------------------
function visibleProjects(userId: string, workspaceId: string) {
  const visible = visibleProjectIds(userId, workspaceId);
  return (
    getDb()
      .prepare("select id, key, name from projects where workspace_id = ? and status = 'active' order by key")
      .all(workspaceId) as { id: string; key: string; name: string }[]
  ).filter((p) => visible.has(p.id));
}

const HELP = [
  "*ProjectFlow in Slack*",
  "`/projectflow MA Fix the login page` creates an issue in project MA.",
  "`/projectflow Fix the login page` uses the default project.",
  "`/projectflow projects` lists the projects you can file into.",
  "`/projectflow link` connects your Slack account to ProjectFlow.",
  "You can also use *Create issue* from any message's ⋯ menu.",
].join("\n");

function createFor(
  user: UserRow,
  conn: SlackConnection,
  projectId: string | null,
  title: string,
  description: string,
): SlackReply {
  if (!projectId) {
    return ephemeral("Start with a project key, like `/projectflow MA Fix the login page`, or ask an admin to pick a default project.");
  }
  const role = workspaceRole(user.id, conn.workspace_id);
  if (!canWrite(role)) return ephemeral("Your ProjectFlow role can't create issues.");
  try {
    const issue = issues.createIssue(user.id, projectId, { title: title.slice(0, 200), description });
    const key = (getDb().prepare("select key from projects where id = ?").get(projectId) as { key: string }).key;
    const url = issueUrl(issue.id);
    const label = `${key}-${issue.number}`;
    const isPrivate = (
      getDb().prepare("select visibility from projects where id = ?").get(projectId) as { visibility: string }
    ).visibility === "private";
    // Private projects answer only to the person who asked.
    return {
      response_type: isPrivate ? "ephemeral" : "in_channel",
      text: `Created ${url ? `<${url}|${label}>` : `*${label}*`}: ${slackEscape(issue.title)}`,
    };
  } catch (error) {
    if (error instanceof HttpError) {
      return ephemeral(error.status === 404 ? "I couldn't find that project." : error.message);
    }
    throw error;
  }
}

export async function handleCommand(conn: SlackConnection, form: URLSearchParams): Promise<SlackReply> {
  const text = (form.get("text") ?? "").trim();
  const slackUserId = form.get("user_id") ?? "";
  const slackUserName = form.get("user_name");
  const word = text.split(/\s+/)[0]?.toLowerCase() ?? "";

  if (!text || word === "help") return ephemeral(HELP);
  if (word === "link") return ephemeral(linkInstructions(conn, slackUserId, slackUserName));

  const user = await resolveUser(conn, slackUserId);
  if (!user) return ephemeral(linkInstructions(conn, slackUserId, slackUserName));

  const projects = visibleProjects(user.id, conn.workspace_id);
  if (word === "projects") {
    if (projects.length === 0) return ephemeral("You don't have any projects yet.");
    return ephemeral(projects.map((p) => `*${p.key}* ${slackEscape(p.name)}`).join("\n"));
  }

  const first = text.split(/\s+/)[0];
  const byKey = projects.find((p) => p.key === first.toUpperCase());
  const rest = byKey ? text.slice(first.length).trim() : text;
  if (!rest) return ephemeral("Add a title after the project key, like `/projectflow MA Fix the login page`.");
  const projectId =
    byKey?.id ?? (conn.default_project_id && projects.some((p) => p.id === conn.default_project_id) ? conn.default_project_id : null);
  return createFor(user, conn, projectId, rest, "Filed from Slack.");
}

export async function handleMessageAction(
  conn: SlackConnection,
  payload: {
    callback_id?: string;
    user?: { id?: string; name?: string };
    message?: { text?: string; ts?: string; permalink?: string };
    channel?: { id?: string; name?: string };
  },
): Promise<SlackReply> {
  if (payload.callback_id !== "projectflow_create_issue") return ephemeral("I don't know that action.");
  const slackUserId = payload.user?.id ?? "";
  const user = await resolveUser(conn, slackUserId);
  if (!user) return ephemeral(linkInstructions(conn, slackUserId, payload.user?.name ?? null));

  const text = (payload.message?.text ?? "").trim();
  if (!text) return ephemeral("That message has no text to turn into an issue.");
  const title = text.split("\n")[0].replace(/<[^>|]+\|([^>]+)>/g, "$1").replace(/<([^>]+)>/g, "$1").slice(0, 120);

  let permalink: string | null = null;
  if (conn.bot_token && payload.channel?.id && payload.message?.ts) {
    try {
      const result = await slackApi("chat.getPermalink", conn.bot_token, {
        channel: payload.channel.id,
        message_ts: payload.message.ts,
      });
      if (result.ok && typeof result.permalink === "string" && result.permalink.startsWith("https://")) {
        permalink = result.permalink;
      }
    } catch {
      // the issue is still created, just without the link
    }
  }
  const where = payload.channel?.name ? ` in #${payload.channel.name}` : "";
  const description = `${text}\n\n— From Slack${where}${permalink ? `: ${permalink}` : ""}`;

  const projects = visibleProjects(user.id, conn.workspace_id);
  const projectId =
    conn.default_project_id && projects.some((p) => p.id === conn.default_project_id) ? conn.default_project_id : null;
  if (!projectId) {
    return ephemeral("Ask a ProjectFlow admin to pick a default project for Slack, or use `/projectflow KEY title`.");
  }
  return createFor(user, conn, projectId, title, description);
}
