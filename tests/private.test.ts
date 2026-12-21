import { beforeEach, describe, expect, it } from "vitest";

import * as attachments from "@/server/attachments";
import * as auth from "@/server/auth";
import { getDb, migrate, openDatabase, setDb } from "@/server/db";
import { HttpError } from "@/server/errors";
import * as issues from "@/server/issues";
import * as labels from "@/server/labels";
import { handleRpc } from "@/server/mcp";
import * as notifications from "@/server/notifications";
import { MIGRATIONS } from "@/server/schema";
import * as ws from "@/server/workspaces";
import Database from "better-sqlite3";

function status(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
}

function join(adminId: string, workspaceId: string, email: string) {
  ws.createInvite(adminId, workspaceId, { email });
  const user = auth.register({ email, password: "password1" });
  const row = getDb().prepare("select * from users where id = ?").get(user.id) as never;
  ws.acceptInvite(row, ws.myInvites(row)[0].id);
  return { ...user, row };
}

function world() {
  const { user: admin } = auth.completeSetup({ email: "ada@example.com", password: "correct-horse", workspaceName: "Acme" });
  const workspace = getDb().prepare("select * from workspaces").get() as { id: string; slug: string };
  const lead = join(admin.id, workspace.id, "lead@example.com");
  const outsider = join(admin.id, workspace.id, "bob@example.com");
  const open = ws.createProject(admin.id, workspace.id, { name: "Web", key: "WEB" });
  const secret = ws.createProject(lead.id, workspace.id, { name: "Payroll", key: "PAY", visibility: "private" });
  return { admin, lead, outsider, workspace, open, secret };
}

beforeEach(() => setDb(openDatabase(":memory:")));

describe("private projects", () => {
  it("hides a private project and its issues from non-members", () => {
    const w = world();
    const issue = issues.createIssue(w.lead.id, w.secret.id, { title: "Salary bands" });
    issues.createIssue(w.lead.id, w.open.id, { title: "Landing page" });

    // The creator, and workspace admins, can see it.
    expect(issues.listProjectIssues(w.lead.id, w.secret.id)).toHaveLength(1);
    expect(issues.listProjectIssues(w.admin.id, w.secret.id)).toHaveLength(1);

    // Anyone else gets a 404, as if it didn't exist.
    expect(status(() => issues.listProjectIssues(w.outsider.id, w.secret.id))).toBe(404);
    expect(status(() => issues.getIssueDetail(w.outsider.id, issue.id))).toBe(404);
    expect(status(() => issues.addComment(w.outsider.id, issue.id, "hi"))).toBe(404);
    expect(status(() => issues.updateIssue(w.outsider.id, issue.id, { title: "x" }))).toBe(404);
    expect(status(() => issues.createIssue(w.outsider.id, w.secret.id, { title: "x" }))).toBe(404);
    expect(status(() => attachments.listAttachments(w.outsider.id, issue.id))).toBe(404);

    // Workspace-wide lists, search and activity leave it out.
    expect(issues.listWorkspaceIssues(w.outsider.id, w.workspace.id).map((i) => i.title)).toEqual(["Landing page"]);
    expect(issues.searchIssues(w.outsider.id, w.workspace.id, "salary")).toHaveLength(0);
    expect(issues.searchIssues(w.outsider.id, w.workspace.id, "PAY-1")).toHaveLength(0);
    expect(issues.searchIssues(w.lead.id, w.workspace.id, "salary")).toHaveLength(1);
    expect(issues.listActivities(w.outsider.id, w.workspace.id).every((a) => a.project_id !== w.secret.id)).toBe(true);

    const ctx = ws.loadWorkspaceContext(w.outsider.row, w.workspace.slug)!;
    expect(ctx.projects.map((p) => p.key)).toEqual(["WEB"]);
    expect(Object.keys(ctx.statuses)).not.toContain(w.secret.id);
  });

  it("lets the lead add members, and only members can be assigned or notified", () => {
    const w = world();
    const issue = issues.createIssue(w.lead.id, w.secret.id, { title: "Bands" });
    expect(status(() => issues.updateIssue(w.lead.id, issue.id, { assignee_id: w.outsider.id }))).toBe(400);
    // A mention of someone outside the project doesn't notify them.
    issues.addComment(w.lead.id, issue.id, "@bob can you check?");
    expect(notifications.listInbox(w.outsider.id, w.workspace.id)).toHaveLength(0);

    expect(status(() => ws.addProjectMember(w.outsider.id, w.secret.id, { user_id: w.outsider.id }))).toBe(404);
    ws.addProjectMember(w.lead.id, w.secret.id, { user_id: w.outsider.id });
    expect(issues.listProjectIssues(w.outsider.id, w.secret.id)).toHaveLength(1);
    issues.updateIssue(w.lead.id, issue.id, { assignee_id: w.outsider.id });
    expect(notifications.listInbox(w.outsider.id, w.workspace.id).map((n) => n.kind)).toContain("assigned");

    // A plain member can leave, but can't remove others or change the project.
    expect(status(() => ws.removeProjectMember(w.outsider.id, w.secret.id, w.lead.id))).toBe(403);
    expect(status(() => ws.updateProject(w.outsider.id, w.secret.id, { visibility: "workspace" }))).toBe(403);
    ws.removeProjectMember(w.outsider.id, w.secret.id, w.outsider.id);
    expect(status(() => issues.getIssueDetail(w.outsider.id, issue.id))).toBe(404);
    // Their old notifications about it are hidden too.
    expect(notifications.listInbox(w.outsider.id, w.workspace.id)).toHaveLength(0);
    expect(notifications.unreadCount(w.outsider.id, w.workspace.id).unread).toBe(0);
  });

  it("switches between private and workspace-wide, keeping the person who switched", () => {
    const w = world();
    ws.updateProject(w.admin.id, w.open.id, { visibility: "private" });
    expect(status(() => issues.listProjectIssues(w.outsider.id, w.open.id))).toBe(404);
    expect(ws.listProjectMembers(w.admin.id, w.open.id).map((m) => m.email)).toContain("ada@example.com");
    ws.updateProject(w.admin.id, w.open.id, { visibility: "workspace" });
    expect(issues.listProjectIssues(w.outsider.id, w.open.id)).toEqual([]);
    expect(status(() => ws.updateProject(w.admin.id, w.open.id, { visibility: "secret" }))).toBe(400);
  });

  it("hides links to private issues and keeps MCP inside what the key's owner can see", () => {
    const w = world();
    const hidden = issues.createIssue(w.lead.id, w.secret.id, { title: "Hidden" });
    const shown = issues.createIssue(w.lead.id, w.open.id, { title: "Shown" });
    issues.addLink(w.lead.id, shown.id, { sourceId: hidden.id, targetId: shown.id, type: "blocks" });
    expect(issues.listLinks(w.lead.id, shown.id)).toHaveLength(1);
    expect(issues.listLinks(w.outsider.id, shown.id)).toHaveLength(0);

    const call = (name: string, args: Record<string, unknown>) =>
      handleRpc(w.outsider.row, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) as {
        result: { content: { text: string }[]; isError?: boolean };
      };
    const projects = JSON.parse(call("list_projects", { workspace: w.workspace.slug }).result.content[0].text);
    expect(projects.map((p: { key: string }) => p.key)).toEqual(["WEB"]);
    expect(call("list_issues", { workspace: w.workspace.slug, project: "PAY" }).result.isError).toBe(true);
    expect(call("get_issue", { workspace: w.workspace.slug, issue: "PAY-1" }).result.isError).toBe(true);
  });

  it("drops project memberships when someone leaves the workspace", () => {
    const w = world();
    ws.addProjectMember(w.lead.id, w.secret.id, { user_id: w.outsider.id });
    ws.leaveWorkspace(w.outsider.id, w.workspace.id);
    const left = getDb().prepare("select count(*) as n from project_members where user_id = ?").get(w.outsider.id) as { n: number };
    expect(left.n).toBe(0);
  });
});

describe("labels", () => {
  it("creates labels from issues, recolours, renames and deletes them everywhere", () => {
    const w = world();
    const issue = issues.createIssue(w.lead.id, w.open.id, { title: "x", labels: ["Bug", "ui"] });
    const names = labels.listLabels(w.outsider.id, w.workspace.id).map((l) => l.name);
    expect(names).toEqual(["bug", "ui"]);

    const bug = labels.listLabels(w.admin.id, w.workspace.id).find((l) => l.name === "bug")!;
    expect(status(() => labels.updateLabel(w.outsider.id, bug.id, { color: "#EF4444" }))).toBe(403);
    expect(status(() => labels.updateLabel(w.admin.id, bug.id, { color: "red" }))).toBe(400);
    labels.updateLabel(w.admin.id, bug.id, { name: "defect", color: "#ef4444" });
    expect(issues.getIssueDetail(w.lead.id, issue.id).labels).toEqual(["defect", "ui"]);
    expect(labels.listLabels(w.admin.id, w.workspace.id).find((l) => l.name === "defect")!.color).toBe("#EF4444");

    expect(status(() => labels.createLabel(w.lead.id, w.workspace.id, { name: "UI" }))).toBe(409);
    labels.deleteLabel(w.admin.id, bug.id);
    expect(issues.getIssueDetail(w.lead.id, issue.id).labels).toEqual(["ui"]);
  });
});

describe("upgrade to schema 4", () => {
  it("keeps projects open to the workspace and turns used labels into workspace labels", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    for (const sql of MIGRATIONS.slice(0, 3)) db.exec(sql);
    db.pragma("user_version = 3");
    const ts = new Date().toISOString();
    db.prepare("insert into users (id, email, password_hash, full_name, created_at, updated_at) values ('u', 'a@x.io', 'x', 'A', ?, ?)").run(ts, ts);
    db.prepare("insert into workspaces (id, name, slug, created_by, created_at, updated_at) values ('w', 'W', 'w', 'u', ?, ?)").run(ts, ts);
    db.prepare("insert into projects (id, workspace_id, key, name, created_at, updated_at) values ('p', 'w', 'MA', 'M', ?, ?)").run(ts, ts);
    db.prepare(
      `insert into issues (id, project_id, number, title, status, priority, reporter_id, labels, created_at, updated_at)
       values ('i', 'p', 1, 't', 'todo', 'low', 'u', '["bug","ux"]', ?, ?)`,
    ).run(ts, ts);
    migrate(db);
    expect((db.prepare("select visibility from projects").get() as { visibility: string }).visibility).toBe("workspace");
    const rows = db.prepare("select name, id from labels order by name").all() as { name: string; id: string }[];
    expect(rows.map((r) => r.name)).toEqual(["bug", "ux"]);
    expect(rows[0].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
