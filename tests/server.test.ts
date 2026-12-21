import { beforeEach, describe, expect, it } from "vitest";

import * as auth from "@/server/auth";
import { getDb, openDatabase, setDb } from "@/server/db";
import { HttpError } from "@/server/errors";
import * as issues from "@/server/issues";
import type { UserRow } from "@/server/mappers";
import * as ws from "@/server/workspaces";

function user(id: string): UserRow {
  return getDb().prepare("select * from users where id = ?").get(id) as UserRow;
}

function status(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
}

/** Admin with a workspace, plus a member, a viewer and an outsider. */
function world() {
  const { user: admin, workspaceSlug } = auth.completeSetup({
    name: "Ada",
    email: "ada@example.com",
    password: "correct-horse",
    workspaceName: "Acme",
  });
  const workspace = getDb()
    .prepare("select * from workspaces where slug = ?")
    .get(workspaceSlug) as { id: string };

  ws.createInvite(admin.id, workspace.id, { email: "mem@example.com", role: "member" });
  ws.createInvite(admin.id, workspace.id, { email: "view@example.com", role: "viewer" });
  const member = auth.register({ name: "Mem", email: "mem@example.com", password: "password1" });
  const viewer = auth.register({ name: "Vi", email: "view@example.com", password: "password1" });
  for (const p of [member, viewer]) {
    const [invite] = ws.myInvites(user(p.id));
    ws.acceptInvite(user(p.id), invite.id);
  }
  auth.setSignupMode(user(admin.id), "open");
  const outsider = auth.register({ name: "Out", email: "out@example.com", password: "password1" });

  const project = ws.createProject(admin.id, workspace.id, { name: "Mobile", key: "MA" });
  return { admin, member, viewer, outsider, workspace, project };
}

beforeEach(() => {
  setDb(openDatabase(":memory:"));
});

describe("first-run setup", () => {
  it("creates the instance admin once and then locks", () => {
    expect(auth.isSetupComplete()).toBe(false);
    const result = auth.completeSetup({
      name: "Ada",
      email: "Ada@Example.com",
      password: "correct-horse",
      workspaceName: "Acme Inc",
    });
    expect(result.workspaceSlug).toBe("acme-inc");
    expect(user(result.user.id).is_instance_admin).toBe(1);
    expect(user(result.user.id).email).toBe("ada@example.com");
    expect(status(() => auth.completeSetup({ email: "b@example.com", password: "12345678" }))).toBe(403);
  });

  it("never returns the password hash", () => {
    const { user: profile } = auth.completeSetup({ email: "a@example.com", password: "12345678" });
    expect(JSON.stringify(profile)).not.toContain("scrypt");
  });
});

describe("accounts and sessions", () => {
  it("is invite only by default after setup", () => {
    auth.completeSetup({ email: "a@example.com", password: "12345678" });
    expect(status(() => auth.register({ email: "x@example.com", password: "12345678" }))).toBe(403);
  });

  it("checks passwords and session tokens", () => {
    const { user: admin } = auth.completeSetup({ email: "a@example.com", password: "12345678" });
    expect(status(() => auth.login({ email: "a@example.com", password: "wrong-pass" }))).toBe(401);
    expect(status(() => auth.login({ email: "nobody@example.com", password: "12345678" }))).toBe(401);
    expect(auth.login({ email: "A@example.com", password: "12345678" }).id).toBe(admin.id);

    const session = auth.createSession(admin.id);
    expect(auth.userFromSessionToken(session.token)?.id).toBe(admin.id);
    expect(auth.userFromSessionToken("forged")).toBeNull();
    auth.deleteSession(session.token);
    expect(auth.userFromSessionToken(session.token)).toBeNull();
  });

  it("only lets the instance admin change sign-up rules", () => {
    const w = world();
    expect(status(() => auth.setSignupMode(user(w.member.id), "open"))).toBe(403);
  });
});

describe("workspace permissions (ported from the RLS policies)", () => {
  it("hides workspaces from non-members", () => {
    const w = world();
    expect(ws.loadWorkspaceContext(user(w.outsider.id), "acme")).toBeNull();
    expect(status(() => issues.listProjectIssues(w.outsider.id, w.project.id))).toBe(404);
    expect(ws.loadWorkspaceContext(user(w.viewer.id), "acme")?.role).toBe("viewer");
  });

  it("protects the owner and limits role changes to admins", () => {
    const w = world();
    const members = ws.loadWorkspaceContext(user(w.admin.id), "acme")!.members;
    const ownerRow = members.find((m) => m.role === "owner")!;
    const memberRow = members.find((m) => m.user_id === w.member.id)!;

    expect(status(() => ws.changeMemberRole(w.admin.id, ownerRow.id, "member"))).toBe(403);
    expect(status(() => ws.changeMemberRole(w.admin.id, memberRow.id, "owner"))).toBe(400);
    expect(status(() => ws.changeMemberRole(w.member.id, memberRow.id, "admin"))).toBe(403);
    ws.changeMemberRole(w.admin.id, memberRow.id, "admin");
    // Admins still can't remove the owner; anyone can leave.
    expect(status(() => ws.removeMember(w.member.id, ownerRow.id))).toBe(403);
    expect(status(() => ws.leaveWorkspace(w.admin.id, w.workspace.id))).toBe(403);
    ws.leaveWorkspace(w.viewer.id, w.workspace.id);
  });

  it("only the owner deletes a workspace", () => {
    const w = world();
    expect(status(() => ws.deleteWorkspace(w.member.id, w.workspace.id))).toBe(403);
    ws.deleteWorkspace(w.admin.id, w.workspace.id);
    expect(getDb().prepare("select count(*) as n from issues").get()).toEqual({ n: 0 });
  });

  it("rejects reserved and duplicate workspace URLs", () => {
    const w = world();
    expect(status(() => ws.createWorkspace(w.admin.id, "API", "api"))).toBe(400);
    expect(status(() => ws.createWorkspace(w.admin.id, "Acme 2", "acme"))).toBe(409);
  });

  it("validates project keys", () => {
    const w = world();
    expect(status(() => ws.createProject(w.admin.id, w.workspace.id, { name: "X", key: "1A" }))).toBe(400);
    expect(status(() => ws.createProject(w.admin.id, w.workspace.id, { name: "X", key: "MA" }))).toBe(409);
    expect(status(() => ws.createProject(w.viewer.id, w.workspace.id, { name: "X", key: "XY" }))).toBe(403);
  });

  it("invites go only to the invited email", () => {
    const w = world();
    const invite = ws.createInvite(w.admin.id, w.workspace.id, { email: "late@example.com" });
    expect(status(() => ws.acceptInvite(user(w.outsider.id), invite.id))).toBe(403);
    expect(status(() => ws.createInvite(w.member.id, w.workspace.id, { email: "z@example.com" }))).toBe(403);
    expect(status(() => ws.createInvite(w.admin.id, w.workspace.id, { email: "mem@example.com" }))).toBe(409);
  });
});

describe("issues", () => {
  it("numbers issues per project and records the reporter from the session", () => {
    const w = world();
    const a = issues.createIssue(w.member.id, w.project.id, { title: "First", reporter_id: w.admin.id });
    const b = issues.createIssue(w.admin.id, w.project.id, { title: "Second", labels: ["Bug", "bug"] });
    expect([a.number, b.number]).toEqual([1, 2]);
    expect(a.reporter_id).toBe(w.member.id);
    expect(b.labels).toEqual(["bug"]);
    expect(a.reporter?.full_name).toBe("Mem");
  });

  it("blocks viewers and outsiders from writing", () => {
    const w = world();
    expect(status(() => issues.createIssue(w.viewer.id, w.project.id, { title: "x" }))).toBe(403);
    expect(status(() => issues.createIssue(w.outsider.id, w.project.id, { title: "x" }))).toBe(404);
    const issue = issues.createIssue(w.member.id, w.project.id, { title: "x" });
    expect(status(() => issues.updateIssue(w.viewer.id, issue.id, { title: "y" }))).toBe(403);
  });

  it("tracks completion, logs activity and ignores locked columns", () => {
    const w = world();
    const issue = issues.createIssue(w.member.id, w.project.id, { title: "Ship it" });
    const done = issues.updateIssue(w.member.id, issue.id, {
      status: "done",
      reporter_id: w.admin.id,
      project_id: "elsewhere",
      number: 99,
    });
    expect(done.completed_at).not.toBeNull();
    expect(done.reporter_id).toBe(w.member.id);
    expect(done.number).toBe(1);
    const reopened = issues.updateIssue(w.member.id, issue.id, { status: "todo" });
    expect(reopened.completed_at).toBeNull();

    const feed = issues.listActivities(w.admin.id, w.workspace.id);
    expect(feed.map((a) => a.action)).toEqual(["issue_updated", "issue_updated", "issue_created"]);
    expect(feed[1].details).toEqual({ status: { from: "todo", to: "done" } });
  });

  it("only allows workspace members as assignees", () => {
    const w = world();
    expect(
      status(() => issues.createIssue(w.member.id, w.project.id, { title: "x", assignee_id: w.outsider.id })),
    ).toBe(400);
  });

  it("lets the reporter or an admin delete", () => {
    const w = world();
    const issue = issues.createIssue(w.admin.id, w.project.id, { title: "x" });
    expect(status(() => issues.deleteIssue(w.member.id, issue.id))).toBe(403);
    issues.deleteIssue(w.admin.id, issue.id);
  });

  it("handles comments, links, time entries and search", () => {
    const w = world();
    const a = issues.createIssue(w.member.id, w.project.id, { title: "Login crash on Android" });
    const b = issues.createIssue(w.member.id, w.project.id, { title: "Release 2.0" });

    issues.addComment(w.member.id, a.id, "Repro attached");
    const [comment] = issues.listComments(w.admin.id, a.id);
    expect(comment.author?.id).toBe(w.member.id);
    expect(status(() => issues.editComment(w.admin.id, comment.id, "hijack"))).toBe(403);
    issues.editComment(w.member.id, comment.id, "Repro attached (v2)");
    expect(issues.listComments(w.admin.id, a.id)[0].edited).toBe(true);

    issues.addLink(w.member.id, a.id, { sourceId: a.id, targetId: b.id, type: "blocks" });
    expect(status(() => issues.addLink(w.member.id, a.id, { sourceId: a.id, targetId: b.id, type: "blocks" }))).toBe(409);
    expect(issues.listLinks(w.member.id, b.id)[0].source).toMatchObject({ id: a.id });

    issues.addTimeEntry(w.member.id, a.id, { minutes: 30, note: "triage" });
    expect(issues.listTimeEntries(w.admin.id, a.id)[0]).toMatchObject({ minutes: 30, user: { full_name: "Mem" } });

    expect(issues.searchIssues(w.viewer.id, w.workspace.id, "crash").map((r) => r.id)).toEqual([a.id]);
    expect(issues.searchIssues(w.viewer.id, w.workspace.id, "100%")).toEqual([]);
  });
});
