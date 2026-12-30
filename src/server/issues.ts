import { applyRules } from "@/server/automations";
import { exec, json, many, newId, now, one, transaction } from "@/server/db";
import { badRequest, forbidden, fromDbError, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { findMentions, notify, subscribe, subscribersOf } from "@/server/notifications";
import { ensureLabels } from "@/server/labels";
import { defaultStatusKey, isClosedCategory, lockProject, requireStatus } from "@/server/statuses";
import { emitWebhook } from "@/server/webhooks";
import { toActivity, toIssue, toProfile, type IssueRow, type UserRow } from "@/server/mappers";
import {
  canAdminister,
  canSeeProject,
  requireIssueAccess,
  requireMember,
  requireProjectAccess,
  visibleProjectIds,
} from "@/server/permissions";
import type {
  Activity,
  CommentWithAuthor,
  IssueLinkType,
  IssuePriority,
  IssueStatus,
  IssueWithRelations,
  Profile,
  TimeEntry,
} from "@/lib/database.types";

const PRIORITIES: IssuePriority[] = ["urgent", "high", "medium", "low", "none"];
const LINK_TYPES: IssueLinkType[] = ["blocks", "relates_to", "duplicates"];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
async function profilesById(ids: (string | null)[]): Promise<Map<string, Profile>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const map = new Map<string, Profile>();
  if (unique.length === 0) return map;
  const rows = await many<UserRow>("select * from projectflow.users where id = any($1::text[])", [unique]);
  for (const row of rows) map.set(row.id, toProfile(row));
  return map;
}

async function withRelations(rows: IssueRow[]): Promise<IssueWithRelations[]> {
  const profiles = await profilesById(rows.flatMap((r) => [r.assignee_id, r.reporter_id]));
  return rows.map((row) => ({
    ...toIssue(row),
    assignee: row.assignee_id ? (profiles.get(row.assignee_id) ?? null) : null,
    reporter: profiles.get(row.reporter_id) ?? null,
  }));
}

async function getIssueRow(id: string, lock: "" | "for no key update" = ""): Promise<IssueRow> {
  const row = await one<IssueRow>(`select * from projectflow.issues where id = $1 ${lock}`, [id]);
  if (!row) throw notFound();
  return row;
}

async function logActivity(entry: {
  workspaceId: string;
  projectId: string;
  issueId: string;
  actorId: string;
  action: string;
  details: Record<string, unknown>;
}) {
  await exec(
    `insert into projectflow.activities (id, workspace_id, project_id, issue_id, actor_id, action, details, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      newId(),
      entry.workspaceId,
      entry.projectId,
      entry.issueId,
      entry.actorId,
      entry.action,
      json(entry.details),
      now(),
    ],
  );
}

async function projectKey(projectId: string) {
  const row = await one<{ key: string }>("select key from projectflow.projects where id = $1", [projectId]);
  return row?.key ?? "ISSUE";
}

/** Issue fields sent to webhooks (no email addresses). */
function publicIssue(issue: IssueWithRelations) {
  const { assignee, reporter, ...rest } = issue;
  return {
    ...rest,
    assignee: assignee ? { id: assignee.id, name: assignee.full_name } : null,
    reporter: reporter ? { id: reporter.id, name: reporter.full_name } : null,
  };
}

function issueTopics(projectId: string, issueId: string, workspaceId: string) {
  return [`project:${projectId}`, `issue:${issueId}`, `workspace:${workspaceId}`];
}

/** The assignee must belong to the workspace and be able to see the project. */
async function checkAssignee(workspaceId: string, projectId: string, assigneeId: unknown) {
  if (assigneeId === null || assigneeId === undefined) return null;
  const id = String(assigneeId);
  const member = await one(
    "select 1 from projectflow.workspace_members where workspace_id = $1 and user_id = $2",
    [workspaceId, id],
  );
  if (!member) throw badRequest("The assignee isn't a member of this workspace.");
  if (!(await canSeeProject(id, projectId))) {
    throw badRequest("The assignee isn't a member of this private project.");
  }
  return id;
}

async function checkParent(projectId: string, parentId: unknown, selfId?: string) {
  if (parentId === null || parentId === undefined) return null;
  const id = String(parentId);
  if (id === selfId) throw badRequest("An issue can't be its own parent.");
  const parent = await one<{ project_id: string }>(
    "select project_id from projectflow.issues where id = $1",
    [id],
  );
  if (!parent || parent.project_id !== projectId) {
    throw badRequest("The parent issue must be in the same project.");
  }
  return id;
}

function cleanLabels(value: unknown): string[] {
  if (!Array.isArray(value)) throw badRequest("Labels must be a list.");
  const labels = [...new Set(value.map((l) => String(l).trim().toLowerCase()).filter(Boolean))];
  if (labels.length > 20 || labels.some((l) => l.length > 40)) {
    throw badRequest("Too many labels, or a label is too long.");
  }
  return labels;
}

function cleanDate(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
  // Also rejects days that don't exist, such as 2026-02-31.
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text || text < "0001") {
    throw badRequest("Dates must look like 2026-12-31.");
  }
  return text;
}

function cleanPoints(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 100) throw badRequest("Story points must be 0 to 100.");
  return n;
}

function cleanTitle(value: unknown) {
  const title = String(value ?? "").trim();
  if (title.length < 1 || title.length > 255) throw badRequest("Title must be 1 to 255 characters.");
  return title;
}

function cleanDescription(value: unknown) {
  const text = String(value ?? "");
  if (text.length > 50_000) throw badRequest("Description is too long.");
  return text;
}

// ---------------------------------------------------------------------------
// Reading issues
// ---------------------------------------------------------------------------
export async function listProjectIssues(userId: string, projectId: string): Promise<IssueWithRelations[]> {
  await requireProjectAccess(userId, projectId);
  const rows = await many<IssueRow>(
    "select * from projectflow.issues where project_id = $1 order by sort_order asc, created_at desc",
    [projectId],
  );
  return await withRelations(rows);
}

export async function listWorkspaceIssues(userId: string, workspaceId: string) {
  await requireMember(userId, workspaceId);
  const visible = await visibleProjectIds(userId, workspaceId);
  const rows = (
    await many<IssueRow & { p_key: string; p_name: string; p_workspace_id: string }>(
      `select i.*, p.key as p_key, p.name as p_name, p.workspace_id as p_workspace_id
       from projectflow.issues i join projectflow.projects p on p.id = i.project_id
       where p.workspace_id = $1 order by i.created_at desc`,
      [workspaceId],
    )
  ).filter((row) => visible.has(row.project_id));
  const issues = await withRelations(
    rows.map((row) => {
      const issue: Partial<typeof row> = { ...row };
      delete issue.p_key;
      delete issue.p_name;
      delete issue.p_workspace_id;
      return issue as IssueRow;
    }),
  );
  return issues.map((issue, i) => ({
    ...issue,
    project: {
      id: rows[i].project_id,
      key: rows[i].p_key,
      name: rows[i].p_name,
      workspace_id: rows[i].p_workspace_id,
    },
  }));
}

export async function getIssueDetail(userId: string, issueId: string) {
  await requireIssueAccess(userId, issueId);
  const row = await getIssueRow(issueId);
  const project = await one<{ id: string; key: string; name: string; workspace_id: string }>(
    "select id, key, name, workspace_id from projectflow.projects where id = $1",
    [row.project_id],
  );
  return { ...(await withRelations([row]))[0], project };
}

export async function listSubtasks(userId: string, issueId: string) {
  await requireIssueAccess(userId, issueId);
  return await many(
    "select id, title, number, status, project_id from projectflow.issues where parent_id = $1 order by created_at asc, id asc",
    [issueId],
  );
}

/**
 * Search words as a Postgres tsquery that matches prefixes, or null when
 * there's nothing to search for. Accents and punctuation are treated the same
 * way as in the `issue_search` function in schema.ts.
 */
function searchTerms(text: string): string | null {
  const words = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[!-/:-@[-`{-~]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  return words.length > 0 ? words.map((w) => `'${w}':*`).join(" & ") : null;
}

/**
 * Full-text search over titles and descriptions (prefix match, titles rank
 * higher), plus direct lookup of an issue key such as `MA-12`.
 */
export async function searchIssues(userId: string, workspaceId: string, query: string) {
  await requireMember(userId, workspaceId);
  const visible = await visibleProjectIds(userId, workspaceId);
  const q = query.trim().slice(0, 200);
  if (q.length < 2) return [];

  type Hit = {
    id: string;
    title: string;
    number: number;
    status: IssueStatus;
    project_id: string;
    key: string;
    workspace_id: string;
  };
  const hits: Hit[] = [];

  const keyMatch = q.match(/^([A-Za-z][A-Za-z0-9]{1,9})-(\d+)$/);
  if (keyMatch) {
    const row = await one<Hit>(
      `select i.id, i.title, i.number, i.status, i.project_id, p.key, p.workspace_id
         from projectflow.issues i join projectflow.projects p on p.id = i.project_id
         where p.workspace_id = $1 and p.key = $2 and i.number = $3`,
      [workspaceId, keyMatch[1].toUpperCase(), Number(keyMatch[2])],
    );
    if (row && visible.has(row.project_id)) hits.push(row);
  }

  const terms = searchTerms(q);
  if (terms) {
    const rows = await many<Hit>(
      `select i.id, i.title, i.number, i.status, i.project_id, p.key, p.workspace_id
       from projectflow.issues i
       join projectflow.projects p on p.id = i.project_id
       cross join to_tsquery('simple', $1) q
       where projectflow.issue_search(i.title, i.description) @@ q and p.workspace_id = $2
         and p.id = any($3::text[])
       order by ts_rank('{0.1, 0.1, 0.2, 1.0}', projectflow.issue_search(i.title, i.description), q) desc,
         i.updated_at desc
       limit 9`,
      [terms, workspaceId, [...visible]],
    );
    for (const row of rows) {
      if (!hits.some((h) => h.id === row.id)) hits.push(row);
    }
  }

  return hits.slice(0, 8).map((r) => ({
    id: r.id,
    title: r.title,
    number: r.number,
    status: r.status,
    project: { key: r.key, workspace_id: r.workspace_id },
  }));
}

// ---------------------------------------------------------------------------
// Writing issues
// ---------------------------------------------------------------------------
/** Insert an issue. Column names come from this file, never from the request. */
async function insertRow(row: Record<string, unknown>) {
  const columns = Object.keys(row);
  await exec(
    `insert into projectflow.issues (${columns.join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
}

export async function createIssue(
  userId: string,
  projectId: string,
  input: Record<string, unknown>,
): Promise<IssueWithRelations> {
  const { workspaceId } = await requireProjectAccess(userId, projectId, "write");
  return transaction(async () => {
    await lockProject(projectId);

    const status = (await requireStatus(projectId, input.status ?? (await defaultStatusKey(projectId))))
      .key as IssueStatus;
    const priority = (input.priority ?? "medium") as IssuePriority;
    if (!PRIORITIES.includes(priority)) throw badRequest("Unknown priority.");

    const labels = cleanLabels(input.labels ?? []);
    const values = {
      title: cleanTitle(input.title),
      description: cleanDescription(input.description ?? ""),
      status,
      priority,
      assignee_id: await checkAssignee(workspaceId, projectId, input.assignee_id),
      labels: json(labels),
      due_date: cleanDate(input.due_date),
      story_points: cleanPoints(input.story_points),
      parent_id: await checkParent(projectId, input.parent_id),
      sort_order: Number.isFinite(Number(input.sort_order)) ? Number(input.sort_order) : 0,
    };

    // Project automation rules ("when an issue is created, ...").
    const ruled = await applyRules({
      projectId,
      workspaceId,
      trigger: "issue_created",
      status: values.status,
      labels,
      actorId: userId,
    });
    if (ruled.assignee_id && !input.assignee_id) values.assignee_id = ruled.assignee_id;
    if (ruled.priority && input.priority === undefined) values.priority = ruled.priority as IssuePriority;
    if (ruled.labels) values.labels = json(ruled.labels);
    if (ruled.status && input.status === undefined) {
      values.status = (await requireStatus(projectId, ruled.status)).key as IssueStatus;
    }

    await ensureLabels(workspaceId, JSON.parse(values.labels as string) as string[]);
    const id = newId();
    const ts = now();
    const closed = isClosedCategory((await requireStatus(projectId, values.status)).category);
    // Numbered per project; the row lock keeps two new issues from sharing one.
    const numbered = await one<{ number: number }>(
      "update projectflow.projects set next_issue_number = next_issue_number + 1 where id = $1 returning next_issue_number - 1 as number",
      [projectId],
    );
    if (!numbered) throw notFound();
    const { number } = numbered;
    await insertRow({
      ...values,
      id,
      project_id: projectId,
      number,
      reporter_id: userId,
      completed_at: closed ? ts : null,
      created_at: ts,
      updated_at: ts,
    });
    await logActivity({
      workspaceId,
      projectId,
      issueId: id,
      actorId: userId,
      action: "issue_created",
      details: { title: values.title, number },
    });

    const topics = issueTopics(projectId, id, workspaceId);
    if (values.parent_id) topics.push(`issue:${values.parent_id}`);
    publish({ workspaceId, topics });

    const created = (await withRelations([await getIssueRow(id)]))[0];
    const mentioned = await findMentions(workspaceId, values.description);
    await subscribe(
      id,
      [userId, values.assignee_id, ...mentioned].filter((m) => m !== null),
    );
    if (values.assignee_id) {
      await notify({
        workspaceId,
        issueId: id,
        actorId: userId,
        kind: "assigned",
        recipients: [values.assignee_id],
      });
    }
    await notify({
      workspaceId,
      issueId: id,
      actorId: userId,
      kind: "mentioned",
      recipients: mentioned.filter((m) => m !== values.assignee_id),
    });
    await emitWebhook({
      workspaceId,
      type: "issue.created",
      summary: `${await projectKey(projectId)}-${created.number} created: ${created.title}`,
      data: { issue: publicIssue(created), project_id: projectId },
    });
    return created;
  });
}

/** Only these columns can be changed (same list the old column grants allowed). */
const EDITABLE = [
  "title",
  "description",
  "status",
  "priority",
  "assignee_id",
  "labels",
  "due_date",
  "story_points",
  "parent_id",
  "sort_order",
] as const;

export async function updateIssue(userId: string, issueId: string, patch: Record<string, unknown>) {
  const { workspaceId, projectId } = await requireIssueAccess(userId, issueId, "write");
  return transaction(async () => {
    if ("status" in patch) await lockProject(projectId, "read");
    const old = await getIssueRow(issueId, "for no key update");

    const next: Record<string, unknown> = {};
    for (const key of EDITABLE) {
      if (!(key in patch)) continue;
      const value = patch[key];
      switch (key) {
        case "title":
          next.title = cleanTitle(value);
          break;
        case "description":
          next.description = cleanDescription(value);
          break;
        case "status":
          next.status = (await requireStatus(projectId, value)).key;
          break;
        case "priority":
          if (!PRIORITIES.includes(value as IssuePriority)) throw badRequest("Unknown priority.");
          next.priority = value;
          break;
        case "assignee_id":
          next.assignee_id = await checkAssignee(workspaceId, projectId, value);
          break;
        case "labels":
          next.labels = json(cleanLabels(value));
          break;
        case "due_date":
          next.due_date = cleanDate(value);
          break;
        case "story_points":
          next.story_points = cleanPoints(value);
          break;
        case "parent_id":
          next.parent_id = await checkParent(projectId, value, issueId);
          break;
        case "sort_order": {
          const n = Number(value);
          if (!Number.isFinite(n)) throw badRequest("Invalid sort order.");
          next.sort_order = n;
          break;
        }
      }
    }
    if (Object.keys(next).length === 0) return (await withRelations([old]))[0];

    if ("status" in next && next.status !== old.status) {
      const ruled = await applyRules({
        projectId,
        workspaceId,
        trigger: "status_changed",
        status: String(next.status),
        labels: JSON.parse((next.labels as string | undefined) ?? old.labels) as string[],
        actorId: userId,
      });
      if (ruled.assignee_id && !("assignee_id" in patch)) next.assignee_id = ruled.assignee_id;
      if (ruled.priority && !("priority" in patch)) next.priority = ruled.priority;
      if (ruled.labels) next.labels = json(ruled.labels);
    }

    if (typeof next.labels === "string") await ensureLabels(workspaceId, JSON.parse(next.labels) as string[]);
    const ts = now();
    if ("status" in next && next.status !== old.status) {
      const wasClosed =
        isClosedCategory((await requireStatus(projectId, old.status)).category) && old.completed_at;
      const nowClosed = isClosedCategory((await requireStatus(projectId, next.status)).category);
      next.completed_at = nowClosed ? (wasClosed ? old.completed_at : ts) : null;
    }
    next.updated_at = ts;

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of ["status", "assignee_id", "priority", "title"] as const) {
      if (key in next && next[key] !== old[key]) {
        changes[key] = { from: old[key], to: next[key] };
      }
    }

    // Columns are limited to EDITABLE plus the two timestamps set above.
    const columns = Object.keys(next);
    await exec(
      `update projectflow.issues set ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")} where id = $1`,
      [issueId, ...Object.values(next)],
    );
    if (Object.keys(changes).length > 0) {
      await logActivity({
        workspaceId,
        projectId,
        issueId,
        actorId: userId,
        action: "issue_updated",
        details: changes,
      });
    }

    publish({ workspaceId, topics: issueTopics(projectId, issueId, workspaceId) });
    const updated = (await withRelations([await getIssueRow(issueId)]))[0];

    if ("assignee_id" in next && next.assignee_id && next.assignee_id !== old.assignee_id) {
      await subscribe(issueId, [String(next.assignee_id)]);
      await notify({
        workspaceId,
        issueId,
        actorId: userId,
        kind: "assigned",
        recipients: [String(next.assignee_id)],
      });
    }
    if ("status" in next && next.status !== old.status) {
      await notify({
        workspaceId,
        issueId,
        actorId: userId,
        kind: "status_changed",
        recipients: await subscribersOf(issueId),
        data: { from: old.status, to: next.status },
      });
    }
    if ("description" in next && next.description !== old.description) {
      const before = new Set(await findMentions(workspaceId, old.description));
      const added = (await findMentions(workspaceId, String(next.description))).filter((m) => !before.has(m));
      await subscribe(issueId, added);
      await notify({ workspaceId, issueId, actorId: userId, kind: "mentioned", recipients: added });
    }
    if (Object.keys(changes).length > 0) {
      await emitWebhook({
        workspaceId,
        type: "issue.updated",
        summary: `${await projectKey(projectId)}-${updated.number} updated: ${Object.keys(changes).join(", ")}`,
        data: { issue: publicIssue(updated), changes },
      });
    }
    return updated;
  });
}

export async function deleteIssue(userId: string, issueId: string) {
  const { workspaceId, projectId, role } = await requireIssueAccess(userId, issueId);
  const issue = await getIssueRow(issueId);
  if (issue.reporter_id !== userId && !canAdminister(role)) {
    throw forbidden("Only the reporter or a workspace admin can delete this issue.");
  }
  await exec("delete from projectflow.issues where id = $1", [issueId]);
  const topics = issueTopics(projectId, issueId, workspaceId);
  if (issue.parent_id) topics.push(`issue:${issue.parent_id}`);
  publish({ workspaceId, topics });
  await emitWebhook({
    workspaceId,
    type: "issue.deleted",
    summary: `${await projectKey(projectId)}-${issue.number} deleted: ${issue.title}`,
    data: { issue_id: issueId, project_id: projectId, number: issue.number },
  });
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------
type CommentRow = {
  id: string;
  issue_id: string;
  author_id: string;
  body: string;
  edited: boolean;
  created_at: string;
  updated_at: string;
};

function cleanBody(value: unknown) {
  const body = String(value ?? "").trim();
  if (body.length < 1 || body.length > 10_000) throw badRequest("Comments must be 1 to 10,000 characters.");
  return body;
}

export async function listComments(userId: string, issueId: string): Promise<CommentWithAuthor[]> {
  await requireIssueAccess(userId, issueId);
  const rows = await many<CommentRow>(
    "select * from projectflow.comments where issue_id = $1 order by created_at asc, id asc",
    [issueId],
  );
  const profiles = await profilesById(rows.map((r) => r.author_id));
  return rows.map((r) => ({ ...r, author: profiles.get(r.author_id) ?? null }));
}

export async function addComment(userId: string, issueId: string, bodyInput: unknown) {
  const { workspaceId, projectId } = await requireIssueAccess(userId, issueId, "write");
  await transaction(async () => {
    const ts = now();
    const body = cleanBody(bodyInput);
    const id = newId();
    await exec(
      "insert into projectflow.comments (id, issue_id, author_id, body, created_at, updated_at) values ($1, $2, $3, $4, $5, $6)",
      [id, issueId, userId, body, ts, ts],
    );
    publish({ workspaceId, topics: [`comments:${issueId}`] });

    const mentioned = await findMentions(workspaceId, body);
    const others = (await subscribersOf(issueId)).filter((m) => !mentioned.includes(m));
    await subscribe(issueId, [userId, ...mentioned]);
    const preview = body.length > 140 ? `${body.slice(0, 140)}…` : body;
    await notify({
      workspaceId,
      issueId,
      actorId: userId,
      kind: "mentioned",
      recipients: mentioned,
      data: { preview },
    });
    await notify({
      workspaceId,
      issueId,
      actorId: userId,
      kind: "commented",
      recipients: others,
      data: { preview },
    });
    const issue = await getIssueRow(issueId);
    await emitWebhook({
      workspaceId,
      type: "comment.created",
      summary: `New comment on ${await projectKey(projectId)}-${issue.number}: ${preview}`,
      data: { comment_id: id, issue_id: issueId, author_id: userId, body },
    });
  });
}

async function getComment(commentId: string) {
  const row = await one<CommentRow>("select * from projectflow.comments where id = $1", [commentId]);
  if (!row) throw notFound();
  return row;
}

export async function editComment(userId: string, commentId: string, bodyInput: unknown) {
  const comment = await getComment(commentId);
  const { workspaceId } = await requireIssueAccess(userId, comment.issue_id);
  if (comment.author_id !== userId) throw forbidden("You can only edit your own comments.");
  await exec("update projectflow.comments set body = $1, edited = true, updated_at = $2 where id = $3", [
    cleanBody(bodyInput),
    now(),
    commentId,
  ]);
  publish({ workspaceId, topics: [`comments:${comment.issue_id}`] });
}

export async function deleteComment(userId: string, commentId: string) {
  const comment = await getComment(commentId);
  const { workspaceId, role } = await requireIssueAccess(userId, comment.issue_id);
  if (comment.author_id !== userId && !canAdminister(role)) throw forbidden();
  await exec("delete from projectflow.comments where id = $1", [commentId]);
  publish({ workspaceId, topics: [`comments:${comment.issue_id}`] });
}

// ---------------------------------------------------------------------------
// Links between issues
// ---------------------------------------------------------------------------
export async function listLinks(userId: string, issueId: string) {
  const { workspaceId } = await requireIssueAccess(userId, issueId);
  const visible = await visibleProjectIds(userId, workspaceId);

  const links = await many<{
    id: string;
    source_issue_id: string;
    target_issue_id: string;
    link_type: IssueLinkType;
  }>(
    "select id, source_issue_id, target_issue_id, link_type from projectflow.issue_links where source_issue_id = $1 or target_issue_id = $2",
    [issueId, issueId],
  );
  type Ref = { id: string; title: string; number: number; status: string; project_id: string };
  const refs = new Map(
    (
      await many<Ref>(
        "select id, title, number, status, project_id from projectflow.issues where id = any($1::text[])",
        [links.flatMap((l) => [l.source_issue_id, l.target_issue_id])],
      )
    ).map((r) => [r.id, r]),
  );
  // A link to an issue in a private project the user can't see is left out.
  return links
    .map((link) => ({
      ...link,
      source: refs.get(link.source_issue_id) ?? null,
      target: refs.get(link.target_issue_id) ?? null,
    }))
    .filter(
      (link) =>
        (!link.source || visible.has(link.source.project_id)) &&
        (!link.target || visible.has(link.target.project_id)),
    );
}

export async function addLink(
  userId: string,
  issueId: string,
  input: { sourceId?: unknown; targetId?: unknown; type?: unknown },
) {
  const sourceId = String(input.sourceId ?? "");
  const targetId = String(input.targetId ?? "");
  if (sourceId !== issueId && targetId !== issueId) throw badRequest("The link must involve this issue.");
  const type = (input.type ?? "blocks") as IssueLinkType;
  if (!LINK_TYPES.includes(type)) throw badRequest("Unknown link type.");
  const source = await requireIssueAccess(userId, sourceId, "write");
  const target = await requireIssueAccess(userId, targetId);
  if (source.workspaceId !== target.workspaceId) {
    throw badRequest("Both issues must be in the same workspace.");
  }
  if (sourceId === targetId) throw badRequest("An issue can't link to itself.");
  try {
    await exec(
      "insert into projectflow.issue_links (id, source_issue_id, target_issue_id, link_type, created_by, created_at) values ($1, $2, $3, $4, $5, $6)",
      [newId(), sourceId, targetId, type, userId, now()],
    );
  } catch (error) {
    fromDbError(error, "These issues are already linked.");
  }
  publish({ workspaceId: source.workspaceId, topics: [`issue:${sourceId}`, `issue:${targetId}`] });
}

export async function removeLink(userId: string, linkId: string) {
  const link = await one<{ source_issue_id: string; target_issue_id: string }>(
    "select * from projectflow.issue_links where id = $1",
    [linkId],
  );
  if (!link) throw notFound();
  const { workspaceId } = await requireIssueAccess(userId, link.source_issue_id, "write");
  await exec("delete from projectflow.issue_links where id = $1", [linkId]);
  publish({
    workspaceId,
    topics: [`issue:${link.source_issue_id}`, `issue:${link.target_issue_id}`],
  });
}

// ---------------------------------------------------------------------------
// Time tracking
// ---------------------------------------------------------------------------
export async function listTimeEntries(userId: string, issueId: string) {
  await requireIssueAccess(userId, issueId);
  const rows = await many<TimeEntry & { full_name: string | null }>(
    `select t.*, u.full_name from projectflow.time_entries t left join projectflow.users u on u.id = t.user_id
       where t.issue_id = $1 order by t.created_at desc`,
    [issueId],
  );
  return rows.map(({ full_name, ...entry }) => ({
    ...entry,
    user: full_name === null ? null : { full_name },
  }));
}

export async function addTimeEntry(
  userId: string,
  issueId: string,
  input: { minutes?: unknown; note?: unknown },
) {
  const { workspaceId } = await requireIssueAccess(userId, issueId, "write");
  const minutes = Number(input.minutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw badRequest("Minutes must be a whole number from 1 to 1440.");
  }
  const note =
    String(input.note ?? "")
      .trim()
      .slice(0, 500) || null;
  await exec(
    "insert into projectflow.time_entries (id, issue_id, user_id, minutes, note, created_at) values ($1, $2, $3, $4, $5, $6)",
    [newId(), issueId, userId, minutes, note, now()],
  );
  publish({ workspaceId, topics: [`issue:${issueId}`] });
}

// ---------------------------------------------------------------------------
// Activity feed
// ---------------------------------------------------------------------------
export async function listActivities(userId: string, workspaceId: string, limit = 12) {
  await requireMember(userId, workspaceId);
  const visible = await visibleProjectIds(userId, workspaceId);
  const rows = (
    await many<Omit<Activity, "details"> & { details: string }>(
      "select * from projectflow.activities where workspace_id = $1 order by created_at desc, id desc limit $2",
      [workspaceId, 300],
    )
  )
    .filter((r) => !r.project_id || visible.has(r.project_id))
    .slice(0, Math.min(Math.max(limit, 1), 100));
  const profiles = await profilesById(rows.map((r) => r.actor_id));
  return rows.map((r) => ({ ...toActivity(r), actor: profiles.get(r.actor_id) ?? null }));
}
