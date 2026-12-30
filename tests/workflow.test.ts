import { describe, expect, it } from "vitest";

import * as auth from "@/server/auth";
import * as automations from "@/server/automations";
import { one } from "@/server/db";
import * as issues from "@/server/issues";
import type { UserRow } from "@/server/mappers";
import * as statuses from "@/server/statuses";
import * as ws from "@/server/workspaces";

import { status, freshDatabase } from "./database";

async function world() {
  const { user: admin } = await auth.completeSetup({
    email: "ada@example.com",
    password: "correct-horse",
    workspaceName: "Acme",
  });
  const workspace = (await one<{ id: string }>("select * from projectflow.workspaces"))!;
  await ws.createInvite(admin.id, workspace.id, { email: "m@example.com" });
  const member = await auth.register({ email: "m@example.com", password: "password1" });
  const u = (await one<UserRow>("select * from projectflow.users where id = $1", [member.id]))!;
  await ws.acceptInvite(u, (await ws.myInvites(u))[0].id);
  const project = await ws.createProject(admin.id, workspace.id, { name: "Mobile", key: "MA" });
  return { admin, member, workspace, project };
}

freshDatabase();

describe("per-project workflow", () => {
  it("seeds the default workflow and validates keys", async () => {
    const w = await world();
    expect((await statuses.listStatuses(w.member.id, w.project.id)).map((s) => s.key)).toEqual([
      "backlog",
      "todo",
      "in_progress",
      "in_review",
      "done",
      "canceled",
    ]);
    expect(
      await status(() => issues.createIssue(w.member.id, w.project.id, { title: "x", status: "nope" })),
    ).toBe(400);
  });

  it("supports custom statuses, closing by category, and safe deletes", async () => {
    const w = await world();
    const qa = await statuses.createStatus(w.admin.id, w.project.id, { name: "QA", category: "started" });
    expect(qa.key).toBe("qa");
    expect(await status(() => statuses.createStatus(w.member.id, w.project.id, { name: "X" }))).toBe(403);

    const issue = await issues.createIssue(w.member.id, w.project.id, { title: "x", status: "qa" });
    expect(issue.completed_at).toBeNull();
    const canceled = await issues.updateIssue(w.member.id, issue.id, { status: "canceled" });
    expect(canceled.completed_at).not.toBeNull();
    // Moving between closed statuses keeps the original completion time.
    const done = await issues.updateIssue(w.member.id, issue.id, { status: "done" });
    expect(done.completed_at).toBe(canceled.completed_at);

    await issues.updateIssue(w.member.id, issue.id, { status: "qa" });
    await automations.createRule(w.admin.id, w.project.id, {
      trigger: "status_changed",
      trigger_value: "qa",
      action: "add_label",
      action_value: "needs-test",
    });
    expect(await status(() => statuses.deleteStatus(w.admin.id, qa.id, "qa"))).toBe(400);
    await statuses.deleteStatus(w.admin.id, qa.id, "in_review");
    expect((await issues.getIssueDetail(w.member.id, issue.id)).status).toBe("in_review");
    expect((await automations.listRules(w.admin.id, w.project.id))[0].enabled).toBe(false);
  });

  it("renames without changing the key, and accepts No priority", async () => {
    const w = await world();
    const todo = (await statuses.statusesOf(w.project.id)).find((s) => s.key === "todo")!;
    await statuses.updateStatus(w.admin.id, todo.id, { name: "Ready" });
    expect((await statuses.statusesOf(w.project.id)).find((s) => s.id === todo.id)).toMatchObject({
      key: "todo",
      name: "Ready",
    });
    const issue = await issues.createIssue(w.member.id, w.project.id, { title: "x", priority: "none" });
    expect(issue.priority).toBe("none");
  });
});
