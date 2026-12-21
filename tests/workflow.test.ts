import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";

import * as auth from "@/server/auth";
import * as automations from "@/server/automations";
import { getDb, migrate, openDatabase, setDb } from "@/server/db";
import { HttpError } from "@/server/errors";
import * as issues from "@/server/issues";
import { MIGRATIONS } from "@/server/schema";
import * as statuses from "@/server/statuses";
import * as ws from "@/server/workspaces";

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
  const { user: admin } = auth.completeSetup({ email: "ada@example.com", password: "correct-horse", workspaceName: "Acme" });
  const workspace = getDb().prepare("select * from workspaces").get() as { id: string };
  ws.createInvite(admin.id, workspace.id, { email: "m@example.com" });
  const member = auth.register({ email: "m@example.com", password: "password1" });
  const u = getDb().prepare("select * from users where id = ?").get(member.id) as never;
  ws.acceptInvite(u, ws.myInvites(u)[0].id);
  const project = ws.createProject(admin.id, workspace.id, { name: "Mobile", key: "MA" });
  return { admin, member, workspace, project };
}

beforeEach(() => setDb(openDatabase(":memory:")));

describe("per-project workflow", () => {
  it("seeds the default workflow and validates keys", () => {
    const w = world();
    expect(statuses.listStatuses(w.member.id, w.project.id).map((s) => s.key)).toEqual([
      "backlog", "todo", "in_progress", "in_review", "done", "canceled",
    ]);
    expect(status(() => issues.createIssue(w.member.id, w.project.id, { title: "x", status: "nope" }))).toBe(400);
  });

  it("supports custom statuses, closing by category, and safe deletes", () => {
    const w = world();
    const qa = statuses.createStatus(w.admin.id, w.project.id, { name: "QA", category: "started" });
    expect(qa.key).toBe("qa");
    expect(status(() => statuses.createStatus(w.member.id, w.project.id, { name: "X" }))).toBe(403);

    const issue = issues.createIssue(w.member.id, w.project.id, { title: "x", status: "qa" });
    expect(issue.completed_at).toBeNull();
    const canceled = issues.updateIssue(w.member.id, issue.id, { status: "canceled" });
    expect(canceled.completed_at).not.toBeNull();
    // Moving between closed statuses keeps the original completion time.
    const done = issues.updateIssue(w.member.id, issue.id, { status: "done" });
    expect(done.completed_at).toBe(canceled.completed_at);

    issues.updateIssue(w.member.id, issue.id, { status: "qa" });
    automations.createRule(w.admin.id, w.project.id, { trigger: "status_changed", trigger_value: "qa", action: "add_label", action_value: "needs-test" });
    expect(status(() => statuses.deleteStatus(w.admin.id, qa.id, "qa"))).toBe(400);
    statuses.deleteStatus(w.admin.id, qa.id, "in_review");
    expect(issues.getIssueDetail(w.member.id, issue.id).status).toBe("in_review");
    expect(automations.listRules(w.admin.id, w.project.id)[0].enabled).toBe(false);
  });

  it("renames without changing the key, and accepts No priority", () => {
    const w = world();
    const todo = statuses.statusesOf(w.project.id).find((s) => s.key === "todo")!;
    statuses.updateStatus(w.admin.id, todo.id, { name: "Ready" });
    expect(statuses.statusesOf(w.project.id).find((s) => s.id === todo.id)).toMatchObject({ key: "todo", name: "Ready" });
    const issue = issues.createIssue(w.member.id, w.project.id, { title: "x", priority: "none" });
    expect(issue.priority).toBe("none");
  });
});

describe("upgrading an existing database", () => {
  it("keeps issues, comments and search when migration 3 rebuilds the issues table", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    // Build a schema-2 database by hand.
    db.exec(MIGRATIONS[0]);
    db.exec(MIGRATIONS[1]);
    db.pragma("user_version = 2");
    const ts = new Date().toISOString();
    db.prepare("insert into users (id, email, password_hash, created_at, updated_at) values ('u', 'a@x.io', 'x', ?, ?)").run(ts, ts);
    db.prepare("insert into workspaces (id, name, slug, created_by, created_at, updated_at) values ('w', 'W', 'w', 'u', ?, ?)").run(ts, ts);
    db.prepare("insert into projects (id, workspace_id, key, name, created_at, updated_at) values ('p', 'w', 'MA', 'M', ?, ?)").run(ts, ts);
    db.prepare(
      "insert into issues (id, project_id, number, title, description, status, reporter_id, created_at, updated_at) values ('i', 'p', 1, 'Login crash', 'android', 'in_review', 'u', ?, ?)",
    ).run(ts, ts);
    db.prepare("insert into comments (id, issue_id, author_id, body, created_at, updated_at) values ('c', 'i', 'u', 'hi', ?, ?)").run(ts, ts);

    migrate(db);
    expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.prepare("select count(*) as n from comments").get()).toEqual({ n: 1 });
    expect(db.prepare("select status from issues").get()).toEqual({ status: "in_review" });
    expect(db.prepare("select count(*) as n from project_statuses where project_id = 'p'").get()).toEqual({ n: 6 });
    // Search still works on old rows and new ones after the rebuild.
    expect(db.prepare("select rowid from issues_fts where issues_fts match 'android'").all()).toHaveLength(1);
    db.prepare("update issues set description = 'ios' where id = 'i'").run();
    expect(db.prepare("select rowid from issues_fts where issues_fts match 'android'").all()).toHaveLength(0);
    // Cascades still apply after the rebuild.
    db.prepare("delete from issues where id = 'i'").run();
    expect(db.prepare("select count(*) as n from comments").get()).toEqual({ n: 0 });
  });
});
