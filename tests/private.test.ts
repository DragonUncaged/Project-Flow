import { describe, expect, it } from "vitest";

import * as attachments from "@/server/attachments";
import * as auth from "@/server/auth";
import { one } from "@/server/db";
import * as issues from "@/server/issues";
import * as labels from "@/server/labels";
import { handleRpc } from "@/server/mcp";
import type { UserRow } from "@/server/mappers";
import * as notifications from "@/server/notifications";
import * as ws from "@/server/workspaces";

import { status, freshDatabase } from "./database";

async function join(adminId: string, workspaceId: string, email: string) {
  await ws.createInvite(adminId, workspaceId, { email });
  const user = await auth.register({ email, password: "password1" });
  const row = (await one<UserRow>("select * from projectflow.users where id = $1", [user.id]))!;
  await ws.acceptInvite(row, (await ws.myInvites(row))[0].id);
  return { ...user, row };
}

async function world() {
  const { user: admin } = await auth.completeSetup({
    email: "ada@example.com",
    password: "correct-horse",
    workspaceName: "Acme",
  });
  const workspace = (await one<{ id: string; slug: string }>("select * from projectflow.workspaces"))!;
  const lead = await join(admin.id, workspace.id, "lead@example.com");
  const outsider = await join(admin.id, workspace.id, "bob@example.com");
  const open = await ws.createProject(admin.id, workspace.id, { name: "Web", key: "WEB" });
  const secret = await ws.createProject(lead.id, workspace.id, {
    name: "Payroll",
    key: "PAY",
    visibility: "private",
  });
  return { admin, lead, outsider, workspace, open, secret };
}

freshDatabase();

describe("private projects", () => {
  it("hides a private project and its issues from non-members", async () => {
    const w = await world();
    const issue = await issues.createIssue(w.lead.id, w.secret.id, { title: "Salary bands" });
    await issues.createIssue(w.lead.id, w.open.id, { title: "Landing page" });

    // The creator, and workspace admins, can see it.
    expect(await issues.listProjectIssues(w.lead.id, w.secret.id)).toHaveLength(1);
    expect(await issues.listProjectIssues(w.admin.id, w.secret.id)).toHaveLength(1);

    // Anyone else gets a 404, as if it didn't exist.
    expect(await status(() => issues.listProjectIssues(w.outsider.id, w.secret.id))).toBe(404);
    expect(await status(() => issues.getIssueDetail(w.outsider.id, issue.id))).toBe(404);
    expect(await status(() => issues.addComment(w.outsider.id, issue.id, "hi"))).toBe(404);
    expect(await status(() => issues.updateIssue(w.outsider.id, issue.id, { title: "x" }))).toBe(404);
    expect(await status(() => issues.createIssue(w.outsider.id, w.secret.id, { title: "x" }))).toBe(404);
    expect(await status(() => attachments.listAttachments(w.outsider.id, issue.id))).toBe(404);

    // Workspace-wide lists, search and activity leave it out.
    expect((await issues.listWorkspaceIssues(w.outsider.id, w.workspace.id)).map((i) => i.title)).toEqual([
      "Landing page",
    ]);
    expect(await issues.searchIssues(w.outsider.id, w.workspace.id, "salary")).toHaveLength(0);
    expect(await issues.searchIssues(w.outsider.id, w.workspace.id, "PAY-1")).toHaveLength(0);
    expect(await issues.searchIssues(w.lead.id, w.workspace.id, "salary")).toHaveLength(1);
    expect(
      (await issues.listActivities(w.outsider.id, w.workspace.id)).every((a) => a.project_id !== w.secret.id),
    ).toBe(true);

    const ctx = (await ws.loadWorkspaceContext(w.outsider.row, w.workspace.slug))!;
    expect(ctx.projects.map((p) => p.key)).toEqual(["WEB"]);
    expect(Object.keys(ctx.statuses)).not.toContain(w.secret.id);
  });

  it("lets the lead add members, and only members can be assigned or notified", async () => {
    const w = await world();
    const issue = await issues.createIssue(w.lead.id, w.secret.id, { title: "Bands" });
    expect(await status(() => issues.updateIssue(w.lead.id, issue.id, { assignee_id: w.outsider.id }))).toBe(
      400,
    );
    // A mention of someone outside the project doesn't notify them.
    await issues.addComment(w.lead.id, issue.id, "@bob can you check?");
    expect(await notifications.listInbox(w.outsider.id, w.workspace.id)).toHaveLength(0);

    expect(
      await status(() => ws.addProjectMember(w.outsider.id, w.secret.id, { user_id: w.outsider.id })),
    ).toBe(404);
    await ws.addProjectMember(w.lead.id, w.secret.id, { user_id: w.outsider.id });
    expect(await issues.listProjectIssues(w.outsider.id, w.secret.id)).toHaveLength(1);
    await issues.updateIssue(w.lead.id, issue.id, { assignee_id: w.outsider.id });
    expect((await notifications.listInbox(w.outsider.id, w.workspace.id)).map((n) => n.kind)).toContain(
      "assigned",
    );

    // A plain member can leave, but can't remove others or change the project.
    expect(await status(() => ws.removeProjectMember(w.outsider.id, w.secret.id, w.lead.id))).toBe(403);
    expect(
      await status(() => ws.updateProject(w.outsider.id, w.secret.id, { visibility: "workspace" })),
    ).toBe(403);
    await ws.removeProjectMember(w.outsider.id, w.secret.id, w.outsider.id);
    expect(await status(() => issues.getIssueDetail(w.outsider.id, issue.id))).toBe(404);
    // Their old notifications about it are hidden too.
    expect(await notifications.listInbox(w.outsider.id, w.workspace.id)).toHaveLength(0);
    expect((await notifications.unreadCount(w.outsider.id, w.workspace.id)).unread).toBe(0);
  });

  it("switches between private and workspace-wide, keeping the person who switched", async () => {
    const w = await world();
    await ws.updateProject(w.admin.id, w.open.id, { visibility: "private" });
    expect(await status(() => issues.listProjectIssues(w.outsider.id, w.open.id))).toBe(404);
    expect((await ws.listProjectMembers(w.admin.id, w.open.id)).map((m) => m.email)).toContain(
      "ada@example.com",
    );
    await ws.updateProject(w.admin.id, w.open.id, { visibility: "workspace" });
    expect(await issues.listProjectIssues(w.outsider.id, w.open.id)).toEqual([]);
    expect(await status(() => ws.updateProject(w.admin.id, w.open.id, { visibility: "secret" }))).toBe(400);
  });

  it("hides links to private issues and keeps MCP inside what the key's owner can see", async () => {
    const w = await world();
    const hidden = await issues.createIssue(w.lead.id, w.secret.id, { title: "Hidden" });
    const shown = await issues.createIssue(w.lead.id, w.open.id, { title: "Shown" });
    await issues.addLink(w.lead.id, shown.id, { sourceId: hidden.id, targetId: shown.id, type: "blocks" });
    expect(await issues.listLinks(w.lead.id, shown.id)).toHaveLength(1);
    expect(await issues.listLinks(w.outsider.id, shown.id)).toHaveLength(0);

    const call = async (name: string, args: Record<string, unknown>) =>
      (await handleRpc(w.outsider.row, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      })) as {
        result: { content: { text: string }[]; isError?: boolean };
      };
    const projects = JSON.parse(
      (await call("list_projects", { workspace: w.workspace.slug })).result.content[0].text,
    );
    expect(projects.map((p: { key: string }) => p.key)).toEqual(["WEB"]);
    expect((await call("list_issues", { workspace: w.workspace.slug, project: "PAY" })).result.isError).toBe(
      true,
    );
    expect((await call("get_issue", { workspace: w.workspace.slug, issue: "PAY-1" })).result.isError).toBe(
      true,
    );
  });

  it("drops project memberships when someone leaves the workspace", async () => {
    const w = await world();
    await ws.addProjectMember(w.lead.id, w.secret.id, { user_id: w.outsider.id });
    await ws.leaveWorkspace(w.outsider.id, w.workspace.id);
    const left = await one<{ n: number }>(
      "select count(*) as n from projectflow.project_members where user_id = $1",
      [w.outsider.id],
    );
    expect(left?.n).toBe(0);
  });
});

describe("labels", () => {
  it("creates labels from issues, recolours, renames and deletes them everywhere", async () => {
    const w = await world();
    const issue = await issues.createIssue(w.lead.id, w.open.id, { title: "x", labels: ["Bug", "ui"] });
    const names = (await labels.listLabels(w.outsider.id, w.workspace.id)).map((l) => l.name);
    expect(names).toEqual(["bug", "ui"]);

    const bug = (await labels.listLabels(w.admin.id, w.workspace.id)).find((l) => l.name === "bug")!;
    expect(await status(() => labels.updateLabel(w.outsider.id, bug.id, { color: "#EF4444" }))).toBe(403);
    expect(await status(() => labels.updateLabel(w.admin.id, bug.id, { color: "red" }))).toBe(400);
    await labels.updateLabel(w.admin.id, bug.id, { name: "defect", color: "#ef4444" });
    expect((await issues.getIssueDetail(w.lead.id, issue.id)).labels).toEqual(["defect", "ui"]);
    expect(
      (await labels.listLabels(w.admin.id, w.workspace.id)).find((l) => l.name === "defect")!.color,
    ).toBe("#EF4444");

    expect(await status(() => labels.createLabel(w.lead.id, w.workspace.id, { name: "UI" }))).toBe(409);
    await labels.deleteLabel(w.admin.id, bug.id);
    expect((await issues.getIssueDetail(w.lead.id, issue.id)).labels).toEqual(["ui"]);
  });
});
