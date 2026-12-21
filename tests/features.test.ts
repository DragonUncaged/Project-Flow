import { beforeEach, describe, expect, it } from "vitest";

import * as apiKeys from "@/server/apikeys";
import * as auth from "@/server/auth";
import * as automations from "@/server/automations";
import { getDb, openDatabase, setDb } from "@/server/db";
import { HttpError } from "@/server/errors";
import * as issues from "@/server/issues";
import type { UserRow } from "@/server/mappers";
import * as notifications from "@/server/notifications";
import * as views from "@/server/views";
import * as webhooks from "@/server/webhooks";
import * as ws from "@/server/workspaces";

const user = (id: string) => getDb().prepare("select * from users where id = ?").get(id) as UserRow;

function status(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
}

function world() {
  const { user: admin } = auth.completeSetup({
    name: "Ada Lovelace",
    email: "ada@example.com",
    password: "correct-horse",
    workspaceName: "Acme",
  });
  const workspace = getDb().prepare("select * from workspaces").get() as { id: string };
  ws.createInvite(admin.id, workspace.id, { email: "grace@example.com", role: "member" });
  const member = auth.register({ name: "Grace Hopper", email: "grace@example.com", password: "password1" });
  ws.acceptInvite(user(member.id), ws.myInvites(user(member.id))[0].id);
  auth.setSignupMode(user(admin.id), "open");
  const outsider = auth.register({ name: "Out", email: "out@example.com", password: "password1" });
  const project = ws.createProject(admin.id, workspace.id, { name: "Mobile", key: "MA" });
  return { admin, member, outsider, workspace, project };
}

beforeEach(() => setDb(openDatabase(":memory:")));

describe("invite links", () => {
  it("preview shows only the workspace and email", () => {
    const w = world();
    const invite = ws.createInvite(w.admin.id, w.workspace.id, { email: "new@example.com" });
    expect(ws.invitePreview(invite.id)).toEqual({
      email: "new@example.com",
      role: "member",
      workspace: { name: "Acme" },
    });
    expect(status(() => ws.invitePreview("nope"))).toBe(404);
  });
});

describe("API keys", () => {
  it("acts as the owner and can be revoked", () => {
    const w = world();
    const key = apiKeys.createApiKey(w.member.id, "CI");
    expect(key.token.startsWith("pf_")).toBe(true);
    expect(apiKeys.userFromApiKey(key.token)?.id).toBe(w.member.id);
    expect(apiKeys.listApiKeys(w.member.id)[0]).toMatchObject({ name: "CI", prefix: key.token.slice(0, 7) });
    expect(JSON.stringify(apiKeys.listApiKeys(w.member.id))).not.toContain(key.token);
    expect(status(() => apiKeys.revokeApiKey(w.admin.id, key.id))).toBe(404);
    apiKeys.revokeApiKey(w.member.id, key.id);
    expect(apiKeys.userFromApiKey(key.token)).toBeNull();
    expect(apiKeys.userFromApiKey("pf_forged")).toBeNull();
  });
});

describe("notifications", () => {
  it("notifies assignees, mentions and subscribers, never the actor", () => {
    const w = world();
    const issue = issues.createIssue(w.admin.id, w.project.id, {
      title: "Crash",
      assignee_id: w.member.id,
    });
    let inbox = notifications.listInbox(w.member.id, w.workspace.id);
    expect(inbox.map((n) => n.kind)).toEqual(["assigned"]);
    expect(inbox[0].issue).toMatchObject({ number: 1, project_key: "MA" });
    expect(notifications.listInbox(w.admin.id, w.workspace.id)).toEqual([]);

    // Member comments: the admin (reporter, subscribed) hears about it.
    issues.addComment(w.member.id, issue.id, "Looking now");
    expect(notifications.listInbox(w.admin.id, w.workspace.id)[0]).toMatchObject({
      kind: "commented",
      data: { preview: "Looking now" },
    });

    // @mention by email name or compact full name.
    issues.addComment(w.admin.id, issue.id, "cc @grace and @AdaLovelace");
    inbox = notifications.listInbox(w.member.id, w.workspace.id);
    expect(inbox[0].kind).toBe("mentioned");
    expect(notifications.unreadCount(w.member.id, w.workspace.id).unread).toBe(2);
    notifications.markRead(w.member.id, w.workspace.id, "all");
    expect(notifications.unreadCount(w.member.id, w.workspace.id).unread).toBe(0);

    // Outsiders can't be mentioned or read inboxes.
    expect(notifications.findMentions(w.workspace.id, "@out")).toEqual([]);
    expect(status(() => notifications.listInbox(w.outsider.id, w.workspace.id))).toBe(404);
  });

  it("lets people unsubscribe", () => {
    const w = world();
    const issue = issues.createIssue(w.admin.id, w.project.id, { title: "x" });
    notifications.setSubscribed(w.admin.id, issue.id, false);
    issues.addComment(w.member.id, issue.id, "hello");
    expect(notifications.listInbox(w.admin.id, w.workspace.id)).toEqual([]);
  });
});

describe("automation rules", () => {
  it("applies rules on create and on status change", () => {
    const w = world();
    automations.createRule(w.admin.id, w.project.id, { trigger: "issue_created", action: "add_label", action_value: "triage" });
    automations.createRule(w.admin.id, w.project.id, {
      trigger: "status_changed",
      trigger_value: "in_progress",
      action: "assign_actor",
    });
    const issue = issues.createIssue(w.member.id, w.project.id, { title: "x" });
    expect(issue.labels).toEqual(["triage"]);
    const moved = issues.updateIssue(w.member.id, issue.id, { status: "in_progress" });
    expect(moved.assignee_id).toBe(w.member.id);
  });

  it("only admins manage rules, and rules can't loop", () => {
    const w = world();
    expect(status(() => automations.createRule(w.member.id, w.project.id, { trigger: "issue_created", action: "assign_actor" }))).toBe(403);
    expect(
      status(() =>
        automations.createRule(w.admin.id, w.project.id, {
          trigger: "status_changed",
          trigger_value: "done",
          action: "set_status",
          action_value: "todo",
        }),
      ),
    ).toBe(400);
    expect(
      status(() => automations.createRule(w.admin.id, w.project.id, { trigger: "issue_created", action: "assign_user", action_value: w.outsider.id })),
    ).toBe(400);
  });
});

describe("search and views", () => {
  it("finds words in descriptions and issue keys", () => {
    const w = world();
    const a = issues.createIssue(w.member.id, w.project.id, { title: "Login", description: "Crashes on Android 15" });
    issues.createIssue(w.member.id, w.project.id, { title: "Other" });
    expect(issues.searchIssues(w.member.id, w.workspace.id, "andro").map((r) => r.id)).toEqual([a.id]);
    expect(issues.searchIssues(w.member.id, w.workspace.id, "ma-1").map((r) => r.id)).toEqual([a.id]);
    issues.updateIssue(w.member.id, a.id, { description: "Fixed" });
    expect(issues.searchIssues(w.member.id, w.workspace.id, "android")).toEqual([]);
    expect(issues.searchIssues(w.member.id, w.workspace.id, '"quote')).toEqual([]);
  });

  it("keeps private views private", () => {
    const w = world();
    views.createView(w.member.id, w.workspace.id, { name: "Mine", filters: { status: "todo" } });
    views.createView(w.member.id, w.workspace.id, { name: "Team", filters: {}, shared: true });
    expect(views.listViews(w.admin.id, w.workspace.id).map((v) => v.name)).toEqual(["Team"]);
    expect(views.listViews(w.member.id, w.workspace.id).map((v) => v.name)).toEqual(["Mine", "Team"]);
  });
});

describe("webhooks", () => {
  it("are admin only, hide the secret and sign payloads", () => {
    const w = world();
    expect(status(() => webhooks.createWebhook(w.member.id, w.workspace.id, { url: "https://example.com/h" }))).toBe(403);
    expect(status(() => webhooks.createWebhook(w.admin.id, w.workspace.id, { url: "ftp://x" }))).toBe(400);
    const hook = webhooks.createWebhook(w.admin.id, w.workspace.id, { url: "https://example.com/h" });
    expect(JSON.stringify(webhooks.listWebhooks(w.admin.id, w.workspace.id))).not.toContain(hook.secret);
    expect(webhooks.sign("s", "body")).toMatch(/^sha256=[0-9a-f]{64}$/);
  });
});

describe("MCP server", () => {
  it("lists tools and runs them as the key's owner", async () => {
    const { handleRpc } = await import("@/server/mcp");
    const w = world();
    const me = user(w.member.id);
    const init = handleRpc(me, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) as {
      result: { protocolVersion: string };
    };
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(handleRpc(me, { jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();

    const list = handleRpc(me, { jsonrpc: "2.0", id: 2, method: "tools/list" }) as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map((t) => t.name)).toContain("create_issue");

    const call = (name: string, args: Record<string, unknown>) =>
      handleRpc(me, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: args } }) as {
        result: { content: { text: string }[]; isError?: boolean };
      };
    const created = JSON.parse(
      call("create_issue", { workspace: "acme", project: "MA", title: "From MCP", assignee_email: "ada@example.com" })
        .result.content[0].text,
    );
    expect(created).toMatchObject({ key: "MA-1", assignee: "Ada Lovelace" });
    call("update_issue", { workspace: "acme", issue: "MA-1", status: "in_review" });
    call("add_comment", { workspace: "acme", issue: "MA-1", body: "via MCP" });
    const detail = JSON.parse(call("get_issue", { workspace: "acme", issue: "MA-1" }).result.content[0].text);
    expect(detail).toMatchObject({ status: "in_review", comments: [{ body: "via MCP" }] });

    // The outsider's key can't reach the workspace.
    const outsider = handleRpc(user(w.outsider.id), {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "list_projects", arguments: { workspace: "acme" } },
    }) as { result: { isError: boolean } };
    expect(outsider.result.isError).toBe(true);
  });
});
