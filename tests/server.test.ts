import { describe, expect, it } from "vitest";

import * as auth from "@/server/auth";
import { one } from "@/server/db";
import * as issues from "@/server/issues";
import type { UserRow } from "@/server/mappers";
import * as ws from "@/server/workspaces";

import { status, freshDatabase } from "./database";

async function user(id: string): Promise<UserRow> {
  return (await one<UserRow>("select * from projectflow.users where id = $1", [id]))!;
}

/** Admin with a workspace, plus a member, a viewer and an outsider. */
async function world() {
  const { user: admin, workspaceSlug } = await auth.completeSetup({
    name: "Ada",
    email: "ada@example.com",
    password: "correct-horse",
    workspaceName: "Acme",
  });
  const workspace = (await one<{ id: string }>("select * from projectflow.workspaces where slug = $1", [
    workspaceSlug,
  ]))!;

  await ws.createInvite(admin.id, workspace.id, { email: "mem@example.com", role: "member" });
  await ws.createInvite(admin.id, workspace.id, { email: "view@example.com", role: "viewer" });
  const member = await auth.register({ name: "Mem", email: "mem@example.com", password: "password1" });
  const viewer = await auth.register({ name: "Vi", email: "view@example.com", password: "password1" });
  for (const p of [member, viewer]) {
    const [invite] = await ws.myInvites(await user(p.id));
    await ws.acceptInvite(await user(p.id), invite.id);
  }
  await auth.setSignupMode(await user(admin.id), "open");
  const outsider = await auth.register({ name: "Out", email: "out@example.com", password: "password1" });

  const project = await ws.createProject(admin.id, workspace.id, { name: "Mobile", key: "MA" });
  return { admin, member, viewer, outsider, workspace, project };
}

freshDatabase();

describe("first-run setup", () => {
  it("creates the instance admin once and then locks", async () => {
    expect(await auth.isSetupComplete()).toBe(false);
    const result = await auth.completeSetup({
      name: "Ada",
      email: "Ada@Example.com",
      password: "correct-horse",
      workspaceName: "Acme Inc",
    });
    expect(result.workspaceSlug).toBe("acme-inc");
    expect((await user(result.user.id)).is_instance_admin).toBe(true);
    expect((await user(result.user.id)).email).toBe("ada@example.com");
    expect(await status(() => auth.completeSetup({ email: "b@example.com", password: "12345678" }))).toBe(
      403,
    );
  });

  it("never returns the password hash", async () => {
    const { user: profile } = await auth.completeSetup({ email: "a@example.com", password: "12345678" });
    expect(JSON.stringify(profile)).not.toContain("scrypt");
  });
});

describe("accounts and sessions", () => {
  it("is invite only by default after setup", async () => {
    await auth.completeSetup({ email: "a@example.com", password: "12345678" });
    expect(await status(() => auth.register({ email: "x@example.com", password: "12345678" }))).toBe(403);
  });

  it("checks passwords and session tokens", async () => {
    const { user: admin } = await auth.completeSetup({ email: "a@example.com", password: "12345678" });
    expect(await status(() => auth.login({ email: "a@example.com", password: "wrong-pass" }))).toBe(401);
    expect(await status(() => auth.login({ email: "nobody@example.com", password: "12345678" }))).toBe(401);
    expect((await auth.login({ email: "A@example.com", password: "12345678" })).id).toBe(admin.id);

    const session = await auth.createSession(admin.id);
    expect((await auth.userFromSessionToken(session.token))?.id).toBe(admin.id);
    expect(await auth.userFromSessionToken("forged")).toBeNull();
    await auth.deleteSession(session.token);
    expect(await auth.userFromSessionToken(session.token)).toBeNull();
  });

  it("only lets the instance admin change sign-up rules", async () => {
    const w = await world();
    expect(await status(async () => auth.setSignupMode(await user(w.member.id), "open"))).toBe(403);
  });
});

describe("workspace permissions (ported from the RLS policies)", () => {
  it("hides workspaces from non-members", async () => {
    const w = await world();
    expect(await ws.loadWorkspaceContext(await user(w.outsider.id), "acme")).toBeNull();
    expect(await status(() => issues.listProjectIssues(w.outsider.id, w.project.id))).toBe(404);
    expect((await ws.loadWorkspaceContext(await user(w.viewer.id), "acme"))?.role).toBe("viewer");
  });

  it("protects the owner and limits role changes to admins", async () => {
    const w = await world();
    const members = (await ws.loadWorkspaceContext(await user(w.admin.id), "acme"))!.members;
    const ownerRow = members.find((m) => m.role === "owner")!;
    const memberRow = members.find((m) => m.user_id === w.member.id)!;

    expect(await status(() => ws.changeMemberRole(w.admin.id, ownerRow.id, "member"))).toBe(403);
    expect(await status(() => ws.changeMemberRole(w.admin.id, memberRow.id, "owner"))).toBe(400);
    expect(await status(() => ws.changeMemberRole(w.member.id, memberRow.id, "admin"))).toBe(403);
    await ws.changeMemberRole(w.admin.id, memberRow.id, "admin");
    // Admins still can't remove the owner; anyone can leave.
    expect(await status(() => ws.removeMember(w.member.id, ownerRow.id))).toBe(403);
    expect(await status(() => ws.leaveWorkspace(w.admin.id, w.workspace.id))).toBe(403);
    await ws.leaveWorkspace(w.viewer.id, w.workspace.id);
  });

  it("only the owner deletes a workspace", async () => {
    const w = await world();
    expect(await status(() => ws.deleteWorkspace(w.member.id, w.workspace.id))).toBe(403);
    await ws.deleteWorkspace(w.admin.id, w.workspace.id);
    expect(await one("select count(*) as n from projectflow.issues")).toEqual({ n: 0 });
  });

  it("rejects reserved and duplicate workspace URLs", async () => {
    const w = await world();
    expect(await status(() => ws.createWorkspace(w.admin.id, "API", "api"))).toBe(400);
    expect(await status(() => ws.createWorkspace(w.admin.id, "Acme 2", "acme"))).toBe(409);
  });

  it("validates project keys", async () => {
    const w = await world();
    expect(await status(() => ws.createProject(w.admin.id, w.workspace.id, { name: "X", key: "1A" }))).toBe(
      400,
    );
    expect(await status(() => ws.createProject(w.admin.id, w.workspace.id, { name: "X", key: "MA" }))).toBe(
      409,
    );
    expect(await status(() => ws.createProject(w.viewer.id, w.workspace.id, { name: "X", key: "XY" }))).toBe(
      403,
    );
  });

  it("invites go only to the invited email", async () => {
    const w = await world();
    const invite = await ws.createInvite(w.admin.id, w.workspace.id, { email: "late@example.com" });
    expect(await status(async () => ws.acceptInvite(await user(w.outsider.id), invite.id))).toBe(403);
    expect(await status(() => ws.createInvite(w.member.id, w.workspace.id, { email: "z@example.com" }))).toBe(
      403,
    );
    expect(
      await status(() => ws.createInvite(w.admin.id, w.workspace.id, { email: "mem@example.com" })),
    ).toBe(409);
  });
});

describe("issues", () => {
  it("numbers issues per project and records the reporter from the session", async () => {
    const w = await world();
    const a = await issues.createIssue(w.member.id, w.project.id, {
      title: "First",
      reporter_id: w.admin.id,
    });
    const b = await issues.createIssue(w.admin.id, w.project.id, { title: "Second", labels: ["Bug", "bug"] });
    expect([a.number, b.number]).toEqual([1, 2]);
    expect(a.reporter_id).toBe(w.member.id);
    expect(b.labels).toEqual(["bug"]);
    expect(a.reporter?.full_name).toBe("Mem");
  });

  it("blocks viewers and outsiders from writing", async () => {
    const w = await world();
    expect(await status(() => issues.createIssue(w.viewer.id, w.project.id, { title: "x" }))).toBe(403);
    expect(await status(() => issues.createIssue(w.outsider.id, w.project.id, { title: "x" }))).toBe(404);
    const issue = await issues.createIssue(w.member.id, w.project.id, { title: "x" });
    expect(await status(() => issues.updateIssue(w.viewer.id, issue.id, { title: "y" }))).toBe(403);
  });

  it("tracks completion, logs activity and ignores locked columns", async () => {
    const w = await world();
    const issue = await issues.createIssue(w.member.id, w.project.id, { title: "Ship it" });
    const done = await issues.updateIssue(w.member.id, issue.id, {
      status: "done",
      reporter_id: w.admin.id,
      project_id: "elsewhere",
      number: 99,
    });
    expect(done.completed_at).not.toBeNull();
    expect(done.reporter_id).toBe(w.member.id);
    expect(done.number).toBe(1);
    const reopened = await issues.updateIssue(w.member.id, issue.id, { status: "todo" });
    expect(reopened.completed_at).toBeNull();

    const feed = await issues.listActivities(w.admin.id, w.workspace.id);
    expect(feed.map((a) => a.action)).toEqual(["issue_updated", "issue_updated", "issue_created"]);
    expect(feed[1].details).toEqual({ status: { from: "todo", to: "done" } });
  });

  it("only allows workspace members as assignees", async () => {
    const w = await world();
    expect(
      await status(() =>
        issues.createIssue(w.member.id, w.project.id, { title: "x", assignee_id: w.outsider.id }),
      ),
    ).toBe(400);
  });

  it("lets the reporter or an admin delete", async () => {
    const w = await world();
    const issue = await issues.createIssue(w.admin.id, w.project.id, { title: "x" });
    expect(await status(() => issues.deleteIssue(w.member.id, issue.id))).toBe(403);
    await issues.deleteIssue(w.admin.id, issue.id);
  });

  it("handles comments, links, time entries and search", async () => {
    const w = await world();
    const a = await issues.createIssue(w.member.id, w.project.id, { title: "Login crash on Android" });
    const b = await issues.createIssue(w.member.id, w.project.id, { title: "Release 2.0" });

    await issues.addComment(w.member.id, a.id, "Repro attached");
    const [comment] = await issues.listComments(w.admin.id, a.id);
    expect(comment.author?.id).toBe(w.member.id);
    expect(await status(() => issues.editComment(w.admin.id, comment.id, "hijack"))).toBe(403);
    await issues.editComment(w.member.id, comment.id, "Repro attached (v2)");
    expect((await issues.listComments(w.admin.id, a.id))[0].edited).toBe(true);

    await issues.addLink(w.member.id, a.id, { sourceId: a.id, targetId: b.id, type: "blocks" });
    expect(
      await status(() =>
        issues.addLink(w.member.id, a.id, { sourceId: a.id, targetId: b.id, type: "blocks" }),
      ),
    ).toBe(409);
    expect((await issues.listLinks(w.member.id, b.id))[0].source).toMatchObject({ id: a.id });

    await issues.addTimeEntry(w.member.id, a.id, { minutes: 30, note: "triage" });
    expect((await issues.listTimeEntries(w.admin.id, a.id))[0]).toMatchObject({
      minutes: 30,
      user: { full_name: "Mem" },
    });

    expect((await issues.searchIssues(w.viewer.id, w.workspace.id, "crash")).map((r) => r.id)).toEqual([
      a.id,
    ]);
    expect(await issues.searchIssues(w.viewer.id, w.workspace.id, "100%")).toEqual([]);
  });
});
