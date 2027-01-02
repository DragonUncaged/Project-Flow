import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as auth from "@/server/auth";
import { getDb, migrate, openDatabase, setDb } from "@/server/db";
import { HttpError } from "@/server/errors";
import * as issues from "@/server/issues";
import { MIGRATIONS } from "@/server/schema";
import * as slack from "@/server/slack";
import * as webhooks from "@/server/webhooks";
import * as ws from "@/server/workspaces";

const SECRET = "8f742231b10e8888abcd99yyyzzz85a5".replace(/y|z/g, "0");

function status(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
}

function join(adminId: string, workspaceId: string, email: string, role = "member") {
  ws.createInvite(adminId, workspaceId, { email, role });
  const user = auth.register({ email, password: "password1" });
  const row = getDb().prepare("select * from users where id = ?").get(user.id) as never;
  ws.acceptInvite(row, ws.myInvites(row)[0].id);
  return user;
}

function world() {
  const { user: admin } = auth.completeSetup({ email: "ada@example.com", password: "correct-horse", workspaceName: "Acme" });
  const workspace = getDb().prepare("select * from workspaces").get() as { id: string; slug: string };
  const member = join(admin.id, workspace.id, "bob@example.com");
  const viewer = join(admin.id, workspace.id, "vic@example.com", "viewer");
  const web = ws.createProject(admin.id, workspace.id, { name: "Web", key: "WEB" });
  const pay = ws.createProject(admin.id, workspace.id, { name: "Payroll", key: "PAY", visibility: "private" });
  slack.saveSlackSettings(admin.id, workspace.id, { signing_secret: SECRET, default_project_id: web.id });
  return { admin, member, viewer, workspace, web, pay };
}

function signed(body: string, secret = SECRET, at = Math.floor(Date.now() / 1000)) {
  const timestamp = String(at);
  return { timestamp, signature: slack.slackSignature(secret, timestamp, body) };
}

function connect(teamId = "T1") {
  const body = `team_id=${teamId}&text=help`;
  return slack.verifySlackRequest(signed(body), body, teamId);
}

const command = (text: string, user = "U1") =>
  new URLSearchParams({ team_id: "T1", user_id: user, user_name: "bob", text });

async function linkAs(userId: string, slackUser = "U1") {
  const r = await slack.handleCommand(connect(), command("link", slackUser));
  const code = r.text.match(/code=([A-Za-z0-9_-]+)/)![1];
  slack.confirmLink(userId, code);
  return connect();
}

beforeEach(() => {
  setDb(openDatabase(":memory:"));
  process.env.APP_URL = "https://pm.example.com";
});
afterEach(() => {
  delete process.env.APP_URL;
  slack.setSlackApi(async () => ({ ok: false }));
});

describe("Slack settings", () => {
  it("only admins connect Slack, and the secret is checked and never sent back", () => {
    const w = world();
    expect(status(() => slack.saveSlackSettings(w.member.id, w.workspace.id, { signing_secret: SECRET }))).toBe(403);
    expect(status(() => slack.saveSlackSettings(w.admin.id, w.workspace.id, { signing_secret: "nope" }))).toBe(400);
    expect(status(() => slack.saveSlackSettings(w.admin.id, w.workspace.id, { bot_token: "abc" }))).toBe(400);
    const settings = slack.getSlackSettings(w.admin.id, w.workspace.id);
    expect(settings.connected).toBe(true);
    expect(JSON.stringify(settings)).not.toContain(SECRET);
    const manifest = settings.manifest as { features: { slash_commands: { url: string }[] } };
    expect(manifest.features.slash_commands[0].url).toBe("https://pm.example.com/api/slack/commands");
  });
});

describe("verifying Slack requests", () => {
  it("accepts a correct signature, binds the team, and refuses bad or old requests", () => {
    world();
    const body = "team_id=T1&text=help";
    expect(connect().team_id).toBe("T1");
    expect(() => slack.verifySlackRequest(signed(body, "0".repeat(32)), body, "T1")).toThrow(/match/);
    expect(() => slack.verifySlackRequest(signed(body, SECRET, 1000), body, "T1")).toThrow(/old/);
    expect(() => slack.verifySlackRequest({ timestamp: null, signature: null }, body, "T1")).toThrow(/Missing/);
    // Once bound, another team can't use the same app.
    const other = "team_id=T2&text=help";
    expect(() => slack.verifySlackRequest(signed(other), other, "T2")).toThrow(/match/);
  });
});

describe("/projectflow", () => {
  it("asks an unknown Slack user to link, then files issues as them", async () => {
    const w = world();
    const conn = connect();
    const first = await slack.handleCommand(conn, command("WEB Fix the login page"));
    expect(first.response_type).toBe("ephemeral");
    expect(first.text).toContain("https://pm.example.com/slack/link?code=");

    const code = first.text.match(/code=([A-Za-z0-9_-]+)/)![1];
    expect(slack.previewLink(w.member.id, code).slack_user_name).toBe("bob");
    slack.confirmLink(w.member.id, code);
    expect(status(() => slack.confirmLink(w.member.id, code))).toBe(404); // works once

    const created = await slack.handleCommand(connect(), command("web Fix the login page"));
    expect(created.response_type).toBe("in_channel");
    expect(created.text).toMatch(/^Created <https:\/\/pm\.example\.com\/acme\/projects\/WEB\/list\?issue=.+\|WEB-1>: Fix the login page$/);
    const issue = issues.listProjectIssues(w.member.id, w.web.id)[0];
    expect(issue.reporter_id).toBe(w.member.id);

    // No key: the default project.
    await slack.handleCommand(connect(), command("Crash on save"));
    expect(issues.listProjectIssues(w.member.id, w.web.id)).toHaveLength(2);

    const projects = await slack.handleCommand(connect(), command("projects"));
    expect(projects.text).toContain("WEB");
    expect(projects.text).not.toContain("PAY"); // private, and Bob isn't in it
  });

  it("keeps private projects private and viewers read-only", async () => {
    const w = world();
    const conn = await linkAs(w.member.id);
    const blocked = await slack.handleCommand(conn, command("PAY Salary bands"));
    // PAY isn't visible to Bob, so it's treated as part of the title in the default project.
    expect(blocked.text).toContain("PAY Salary bands");

    ws.addProjectMember(w.admin.id, w.pay.id, { user_id: w.member.id });
    const inPrivate = await slack.handleCommand(connect(), command("PAY Salary bands"));
    expect(inPrivate.response_type).toBe("ephemeral");
    expect(inPrivate.text).toContain("PAY-1");

    const viewerConn = await linkAs(w.viewer.id, "U9");
    const denied = await slack.handleCommand(viewerConn, command("WEB Nope", "U9"));
    expect(denied.text).toContain("can't create");
  });

  it("matches people by email when a bot token is set", async () => {
    const w = world();
    slack.saveSlackSettings(w.admin.id, w.workspace.id, { bot_token: "xoxb-123" });
    slack.setSlackApi(async (method, token, params) => {
      expect(token).toBe("xoxb-123");
      return method === "users.info" && params.user === "U7"
        ? { ok: true, user: { profile: { email: "BOB@example.com" } } }
        : { ok: false };
    });
    const reply = await slack.handleCommand(connect(), command("WEB From email match", "U7"));
    expect(reply.text).toContain("WEB-1");
    const stranger = await slack.handleCommand(connect(), command("WEB Who am I", "U8"));
    expect(stranger.text).toContain("connect your Slack account");
  });
});

describe("Create issue message action", () => {
  it("turns a message into an issue in the default project, with a link back", async () => {
    const w = world();
    slack.saveSlackSettings(w.admin.id, w.workspace.id, { bot_token: "xoxb-123" });
    slack.setSlackApi(async (method) =>
      method === "users.info"
        ? { ok: true, user: { profile: { email: "bob@example.com" } } }
        : { ok: true, permalink: "https://acme.slack.com/archives/C1/p1700000000000100" },
    );
    const reply = await slack.handleMessageAction(connect(), {
      callback_id: "projectflow_create_issue",
      user: { id: "U1", name: "bob" },
      channel: { id: "C1", name: "support" },
      message: { text: "Checkout is broken for <https://x.io|some users>\nSteps: click pay", ts: "1700000000.000100" },
    });
    expect(reply.text).toContain("WEB-1");
    const issue = issues.listProjectIssues(w.member.id, w.web.id)[0];
    expect(issue.title).toBe("Checkout is broken for some users");
    expect(issue.description).toContain("From Slack in #support: https://acme.slack.com/archives/C1/p1700000000000100");
  });
});

describe("Slack channel alerts", () => {
  it("post for open projects, never for private ones", () => {
    const w = world();
    const hook = webhooks.createWebhook(w.admin.id, w.workspace.id, { url: "https://hooks.slack.com/services/T/B/X", kind: "slack" });
    issues.createIssue(w.admin.id, w.web.id, { title: "Open <one>" });
    expect(webhooks.lastTargets).toEqual([hook.id]);
    issues.createIssue(w.admin.id, w.pay.id, { title: "Secret" });
    expect(webhooks.lastTargets).toEqual([]);
    const line = webhooks.slackLine({ workspaceId: w.workspace.id, type: "issue.created", summary: "WEB-1 created: Open <one>", data: {} });
    expect(line).toBe("WEB-1 created: Open &lt;one&gt;");
  });
});

describe("upgrade to schema 5", () => {
  it("keeps existing webhooks", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    for (const sql of MIGRATIONS.slice(0, 4)) db.exec(sql);
    db.pragma("user_version = 4");
    const ts = new Date().toISOString();
    db.prepare("insert into users (id, email, password_hash, full_name, created_at, updated_at) values ('u', 'a@x.io', 'x', 'A', ?, ?)").run(ts, ts);
    db.prepare("insert into workspaces (id, name, slug, created_by, created_at, updated_at) values ('w', 'W', 'w', 'u', ?, ?)").run(ts, ts);
    db.prepare("insert into webhooks (id, workspace_id, url, kind, secret, created_by, created_at) values ('h', 'w', 'https://ntfy.sh/x', 'ntfy', 's', 'u', ?)").run(ts);
    migrate(db);
    expect(db.prepare("select kind from webhooks").get()).toEqual({ kind: "ntfy" });
    db.prepare("insert into webhooks (id, workspace_id, url, kind, secret, created_by, created_at) values ('h2', 'w', 'https://hooks.slack.com/x', 'slack', 's', 'u', ?)").run(ts);
  });
});
