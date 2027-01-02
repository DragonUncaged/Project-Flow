import { applyRules } from "@/server/automations";
import { getDb, newId, now } from "@/server/db";
import { badRequest, forbidden, fromSqliteError, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { findMentions, notify, subscribe, subscribersOf } from "@/server/notifications";
import { ensureLabels } from "@/server/labels";
import { defaultStatusKey, isClosedCategory, requireStatus } from "@/server/statuses";
import { emitWebhook } from "@/server/webhooks";
import {
  toActivity,
  toComment,
  toIssue,
  toProfile,
  type IssueRow,
  type UserRow,
} from "@/server/mappers";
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
function profilesById(ids: (string | null)[]): Map<string, Profile> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const map = new Map<string, Profile>();
  if (unique.length === 0) return map;
  const rows = getDb()
    .prepare(`select * from users where id in (${unique.map(() => "?").join(",")})`)
    .all(...unique) as UserRow[];
  for (const row of rows) map.set(row.id, toProfile(row));
  return map;
}

function withRelations(rows: IssueRow[]): IssueWithRelations[] {
  const profiles = profilesById(rows.flatMap((r) => [r.assignee_id, r.reporter_id]));
  return rows.map((row) => ({
    ...toIssue(row),
    assignee: row.assignee_id ? (profiles.get(row.assignee_id) ?? null) : null,
    reporter: profiles.get(row.reporter_id) ?? null,
  }));
}

function getIssueRow(id: string): IssueRow {
  const row = getDb().prepare("select * from issues where id = ?").get(id) as IssueRow | undefined;
  if (!row) throw notFound();
  return row;
}

function logActivity(entry: {
  workspaceId: string;
  projectId: string;
  issueId: string;
  actorId: string;
  action: string;
  details: Record<string, unknown>;
}) {
  getDb()
    .prepare(
      `insert into activities (id, workspace_id, project_id, issue_id, actor_id, action, details, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      newId(),
      entry.workspaceId,
      entry.projectId,
      entry.issueId,
      entry.actorId,
      entry.action,
      JSON.stringify(entry.details),
      now(),
    );
}

function projectKey(projectId: string) {
  const row = getDb().prepare("select key from projects where id = ?").get(projectId) as
    | { key: string }
    | undefined;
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
function checkAssignee(workspaceId: string, projectId: string, assigneeId: unknown) {
  if (assigneeId === null || assigneeId === undefined) return null;
  const id = String(assigneeId);
  const member = getDb()
    .prepare("select 1 from workspace_members where workspace_id = ? and user_id = ?")
    .get(workspaceId, id);
  if (!member) throw badRequest("The assignee isn't a member of this workspace.");
  if (!canSeeProject(id, projectId)) {
    throw badRequest("The assignee isn't a member of this private project.");
  }
  return id;
}

function checkParent(projectId: string, parentId: unknown, selfId?: string) {
  if (parentId === null || parentId === undefined) return null;
  const id = String(parentId);
  if (id === selfId) throw badRequest("An issue can't be its own parent.");
  const parent = getDb().prepare("select project_id from issues where id = ?").get(id) as
    | { project_id: string }
    | undefined;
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw badRequest("Dates must look like 2026-12-31.");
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
export function listProjectIssues(userId: string, projectId: string): IssueWithRelations[] {
  requireProjectAccess(userId, projectId);
  const rows = getDb()
    .prepare("select * from issues where project_id = ? order by sort_order asc, created_at desc")
    .all(projectId) as IssueRow[];
  return withRelations(rows);
}

export function listWorkspaceIssues(userId: string, workspaceId: string) {
  requireMember(userId, workspaceId);
  const visible = visibleProjectIds(userId, workspaceId);
  const rows = (getDb()
    .prepare(
      `select i.*, p.key as p_key, p.name as p_name, p.workspace_id as p_workspace_id
       from issues i join projects p on p.id = i.project_id
       where p.workspace_id = ? order by i.created_at desc`,
    )
    .all(workspaceId) as (IssueRow & { p_key: string; p_name: string; p_workspace_id: string })[]).filter(
    (row) => visible.has(row.project_id),
  );
  const issues = withRelations(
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

export function getIssueDetail(userId: string, issueId: string) {
  requireIssueAccess(userId, issueId);
  const row = getIssueRow(issueId);
  const project = getDb()
    .prepare("select id, key, name, workspace_id from projects where id = ?")
    .get(row.project_id) as { id: string; key: string; name: string; workspace_id: string };
  return { ...withRelations([row])[0], project };
}

export function listSubtasks(userId: string, issueId: string) {
  requireIssueAccess(userId, issueId);
  return getDb()
    .prepare(
      "select id, title, number, status, project_id from issues where parent_id = ? order by created_at asc, rowid asc",
    )
    .all(issueId);
}

/**
 * Full-text search over titles and descriptions (SQLite FTS5, prefix match),
 * plus direct lookup of an issue key such as `MA-12`.
 */
export function searchIssues(userId: string, workspaceId: string, query: string) {
  requireMember(userId, workspaceId);
  const visible = visibleProjectIds(userId, workspaceId);
  const q = query.trim().slice(0, 200);
  if (q.length < 2) return [];
  const db = getDb();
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
    const row = db
      .prepare(
        `select i.id, i.title, i.number, i.status, i.project_id, p.key, p.workspace_id
         from issues i join projects p on p.id = i.project_id
         where p.workspace_id = ? and p.key = ? and i.number = ?`,
      )
      .get(workspaceId, keyMatch[1].toUpperCase(), Number(keyMatch[2])) as Hit | undefined;
    if (row && visible.has(row.project_id)) hits.push(row);
  }

  const terms = q
    .split(/\s+/)
    .map((t) => t.replace(/"/g, ""))
    .filter(Boolean)
    .map((t) => `"${t}"*`);
  if (terms.length > 0) {
    const rows = db
      .prepare(
        `select i.id, i.title, i.number, i.status, i.project_id, p.key, p.workspace_id
         from issues_fts f
         join issues i on i.rowid = f.rowid
         join projects p on p.id = i.project_id
         where issues_fts match ? and p.workspace_id = ?
         order by bm25(issues_fts, 5.0, 1.0) limit 60`,
      )
      .all(terms.join(" "), workspaceId) as Hit[];
    for (const row of rows) {
      if (visible.has(row.project_id) && !hits.some((h) => h.id === row.id)) hits.push(row);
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
export function createIssue(
  userId: string,
  projectId: string,
  input: Record<string, unknown>,
): IssueWithRelations {
  const { workspaceId } = requireProjectAccess(userId, projectId, "write");
  const db = getDb();

  const status = requireStatus(projectId, input.status ?? defaultStatusKey(projectId)).key as IssueStatus;
  const priority = (input.priority ?? "medium") as IssuePriority;
  if (!PRIORITIES.includes(priority)) throw badRequest("Unknown priority.");

  const labels = cleanLabels(input.labels ?? []);
  const values = {
    title: cleanTitle(input.title),
    description: cleanDescription(input.description ?? ""),
    status,
    priority,
    assignee_id: checkAssignee(workspaceId, projectId, input.assignee_id),
    labels: JSON.stringify(labels),
    due_date: cleanDate(input.due_date),
    story_points: cleanPoints(input.story_points),
    parent_id: checkParent(projectId, input.parent_id),
    sort_order: Number.isFinite(Number(input.sort_order)) ? Number(input.sort_order) : 0,
  };

  // Project automation rules ("when an issue is created, ...").
  const ruled = applyRules({
    projectId,
    workspaceId,
    trigger: "issue_created",
    status: values.status,
    labels,
    actorId: userId,
  });
  if (ruled.assignee_id && !input.assignee_id) values.assignee_id = ruled.assignee_id;
  if (ruled.priority && input.priority === undefined) values.priority = ruled.priority as IssuePriority;
  if (ruled.labels) values.labels = JSON.stringify(ruled.labels);
  if (ruled.status && input.status === undefined) {
    values.status = requireStatus(projectId, ruled.status).key as IssueStatus;
  }

  ensureLabels(workspaceId, JSON.parse(values.labels as string) as string[]);
  const id = newId();
  const ts = now();
  db.transaction(() => {
    // Atomic per-project numbering (was a BEFORE INSERT trigger in Postgres).
    const { number } = db
      .prepare(
        "update projects set next_issue_number = next_issue_number + 1 where id = ? returning next_issue_number - 1 as number",
      )
      .get(projectId) as { number: number };
    db.prepare(
      `insert into issues (id, project_id, number, title, description, status, priority, assignee_id,
         reporter_id, labels, due_date, story_points, parent_id, sort_order, completed_at, created_at, updated_at)
       values (@id, @project_id, @number, @title, @description, @status, @priority, @assignee_id,
         @reporter_id, @labels, @due_date, @story_points, @parent_id, @sort_order, @completed_at, @ts, @ts)`,
    ).run({
      ...values,
      id,
      project_id: projectId,
      number,
      reporter_id: userId,
      completed_at: isClosedCategory(requireStatus(projectId, values.status).category) ? ts : null,
      ts,
    });
    logActivity({
      workspaceId,
      projectId,
      issueId: id,
      actorId: userId,
      action: "issue_created",
      details: { title: values.title, number },
    });
  })();

  const topics = issueTopics(projectId, id, workspaceId);
  if (values.parent_id) topics.push(`issue:${values.parent_id}`);
  publish({ workspaceId, topics });

  const created = withRelations([getIssueRow(id)])[0];
  const mentioned = findMentions(workspaceId, values.description);
  for (const member of [userId, values.assignee_id, ...mentioned]) {
    if (member) subscribe(id, member);
  }
  if (values.assignee_id) {
    notify({ workspaceId, issueId: id, actorId: userId, kind: "assigned", recipients: [values.assignee_id] });
  }
  notify({ workspaceId, issueId: id, actorId: userId, kind: "mentioned", recipients: mentioned.filter((m) => m !== values.assignee_id) });
  emitWebhook({
    workspaceId,
    type: "issue.created",
    projectId,
    issueId: created.id,
    summary: `${projectKey(projectId)}-${created.number} created: ${created.title}`,
    data: { issue: publicIssue(created), project_id: projectId },
  });
  return created;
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

export function updateIssue(userId: string, issueId: string, patch: Record<string, unknown>) {
  const { workspaceId, projectId } = requireIssueAccess(userId, issueId, "write");
  const db = getDb();
  const old = getIssueRow(issueId);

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
        next.status = requireStatus(projectId, value).key;
        break;
      case "priority":
        if (!PRIORITIES.includes(value as IssuePriority)) throw badRequest("Unknown priority.");
        next.priority = value;
        break;
      case "assignee_id":
        next.assignee_id = checkAssignee(workspaceId, projectId, value);
        break;
      case "labels":
        next.labels = JSON.stringify(cleanLabels(value));
        break;
      case "due_date":
        next.due_date = cleanDate(value);
        break;
      case "story_points":
        next.story_points = cleanPoints(value);
        break;
      case "parent_id":
        next.parent_id = checkParent(projectId, value, issueId);
        break;
      case "sort_order": {
        const n = Number(value);
        if (!Number.isFinite(n)) throw badRequest("Invalid sort order.");
        next.sort_order = n;
        break;
      }
    }
  }
  if (Object.keys(next).length === 0) return withRelations([old])[0];

  if ("status" in next && next.status !== old.status) {
    const ruled = applyRules({
      projectId,
      workspaceId,
      trigger: "status_changed",
      status: String(next.status),
      labels: JSON.parse((next.labels as string | undefined) ?? old.labels) as string[],
      actorId: userId,
    });
    if (ruled.assignee_id && !("assignee_id" in patch)) next.assignee_id = ruled.assignee_id;
    if (ruled.priority && !("priority" in patch)) next.priority = ruled.priority;
    if (ruled.labels) next.labels = JSON.stringify(ruled.labels);
  }

  if (typeof next.labels === "string") ensureLabels(workspaceId, JSON.parse(next.labels) as string[]);
  const ts = now();
  if ("status" in next && next.status !== old.status) {
    const wasClosed = isClosedCategory(requireStatus(projectId, old.status).category) && old.completed_at;
    const nowClosed = isClosedCategory(requireStatus(projectId, next.status).category);
    next.completed_at = nowClosed ? (wasClosed ? old.completed_at : ts) : null;
  }
  next.updated_at = ts;

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of ["status", "assignee_id", "priority", "title"] as const) {
    if (key in next && next[key] !== old[key]) {
      changes[key] = { from: old[key], to: next[key] };
    }
  }

  db.transaction(() => {
    const columns = Object.keys(next);
    db.prepare(
      `update issues set ${columns.map((c) => `${c} = @${c}`).join(", ")} where id = @id`,
    ).run({ ...next, id: issueId });
    if (Object.keys(changes).length > 0) {
      logActivity({
        workspaceId,
        projectId,
        issueId,
        actorId: userId,
        action: "issue_updated",
        details: changes,
      });
    }
  })();

  publish({ workspaceId, topics: issueTopics(projectId, issueId, workspaceId) });
  const updated = withRelations([getIssueRow(issueId)])[0];

  if ("assignee_id" in next && next.assignee_id && next.assignee_id !== old.assignee_id) {
    subscribe(issueId, String(next.assignee_id));
    notify({ workspaceId, issueId, actorId: userId, kind: "assigned", recipients: [String(next.assignee_id)] });
  }
  if ("status" in next && next.status !== old.status) {
    notify({
      workspaceId,
      issueId,
      actorId: userId,
      kind: "status_changed",
      recipients: subscribersOf(issueId),
      data: { from: old.status, to: next.status },
    });
  }
  if ("description" in next && next.description !== old.description) {
    const before = new Set(findMentions(workspaceId, old.description));
    const added = findMentions(workspaceId, String(next.description)).filter((m) => !before.has(m));
    added.forEach((m) => subscribe(issueId, m));
    notify({ workspaceId, issueId, actorId: userId, kind: "mentioned", recipients: added });
  }
  if (Object.keys(changes).length > 0) {
    emitWebhook({
      workspaceId,
      type: "issue.updated",
      projectId,
      issueId,
      summary: `${projectKey(projectId)}-${updated.number} ${describeChanges(projectId, changes)}: ${updated.title}`,
      data: { issue: publicIssue(updated), changes },
    });
  }
  return updated;
}

export function deleteIssue(userId: string, issueId: string) {
  const { workspaceId, projectId, role } = requireIssueAccess(userId, issueId);
  const issue = getIssueRow(issueId);
  if (issue.reporter_id !== userId && !canAdminister(role)) {
    throw forbidden("Only the reporter or a workspace admin can delete this issue.");
  }
  getDb().prepare("delete from issues where id = ?").run(issueId);
  const topics = issueTopics(projectId, issueId, workspaceId);
  if (issue.parent_id) topics.push(`issue:${issue.parent_id}`);
  publish({ workspaceId, topics });
  emitWebhook({
    workspaceId,
    type: "issue.deleted",
    projectId,
    summary: `${projectKey(projectId)}-${issue.number} deleted: ${issue.title}`,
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
  edited: number;
  created_at: string;
  updated_at: string;
};

function cleanBody(value: unknown) {
  const body = String(value ?? "").trim();
  if (body.length < 1 || body.length > 10_000) throw badRequest("Comments must be 1 to 10,000 characters.");
  return body;
}

export function listComments(userId: string, issueId: string): CommentWithAuthor[] {
  requireIssueAccess(userId, issueId);
  const rows = getDb()
    .prepare("select * from comments where issue_id = ? order by created_at asc, rowid asc")
    .all(issueId) as CommentRow[];
  const profiles = profilesById(rows.map((r) => r.author_id));
  return rows.map((r) => ({ ...toComment(r), author: profiles.get(r.author_id) ?? null }));
}

export function addComment(userId: string, issueId: string, bodyInput: unknown) {
  const { workspaceId, projectId } = requireIssueAccess(userId, issueId, "write");
  const ts = now();
  const body = cleanBody(bodyInput);
  const id = newId();
  getDb()
    .prepare(
      "insert into comments (id, issue_id, author_id, body, created_at, updated_at) values (?, ?, ?, ?, ?, ?)",
    )
    .run(id, issueId, userId, body, ts, ts);
  publish({ workspaceId, topics: [`comments:${issueId}`] });

  const mentioned = findMentions(workspaceId, body);
  const others = subscribersOf(issueId).filter((m) => !mentioned.includes(m));
  subscribe(issueId, userId);
  mentioned.forEach((m) => subscribe(issueId, m));
  const preview = body.length > 140 ? `${body.slice(0, 140)}…` : body;
  notify({ workspaceId, issueId, actorId: userId, kind: "mentioned", recipients: mentioned, data: { preview } });
  notify({ workspaceId, issueId, actorId: userId, kind: "commented", recipients: others, data: { preview } });
  const issue = getIssueRow(issueId);
  emitWebhook({
    workspaceId,
    type: "comment.created",
    projectId,
    issueId,
    summary: `New comment on ${projectKey(projectId)}-${issue.number}: ${preview}`,
    data: { comment_id: id, issue_id: issueId, author_id: userId, body },
  });
}

function getComment(commentId: string) {
  const row = getDb().prepare("select * from comments where id = ?").get(commentId) as
    | CommentRow
    | undefined;
  if (!row) throw notFound();
  return row;
}

export function editComment(userId: string, commentId: string, bodyInput: unknown) {
  const comment = getComment(commentId);
  const { workspaceId } = requireIssueAccess(userId, comment.issue_id);
  if (comment.author_id !== userId) throw forbidden("You can only edit your own comments.");
  getDb()
    .prepare("update comments set body = ?, edited = 1, updated_at = ? where id = ?")
    .run(cleanBody(bodyInput), now(), commentId);
  publish({ workspaceId, topics: [`comments:${comment.issue_id}`] });
}

export function deleteComment(userId: string, commentId: string) {
  const comment = getComment(commentId);
  const { workspaceId, role } = requireIssueAccess(userId, comment.issue_id);
  if (comment.author_id !== userId && !canAdminister(role)) throw forbidden();
  getDb().prepare("delete from comments where id = ?").run(commentId);
  publish({ workspaceId, topics: [`comments:${comment.issue_id}`] });
}

// ---------------------------------------------------------------------------
// Links between issues
// ---------------------------------------------------------------------------
export function listLinks(userId: string, issueId: string) {
  const { workspaceId } = requireIssueAccess(userId, issueId);
  const visible = visibleProjectIds(userId, workspaceId);
  const db = getDb();
  const links = db
    .prepare(
      "select id, source_issue_id, target_issue_id, link_type from issue_links where source_issue_id = ? or target_issue_id = ?",
    )
    .all(issueId, issueId) as {
    id: string;
    source_issue_id: string;
    target_issue_id: string;
    link_type: IssueLinkType;
  }[];
  const ref = db.prepare("select id, title, number, status, project_id from issues where id = ?");
  type Ref = { id: string; title: string; number: number; status: string; project_id: string };
  // A link to an issue in a private project the user can't see is left out.
  return links
    .map((link) => ({
      ...link,
      source: (ref.get(link.source_issue_id) as Ref | undefined) ?? null,
      target: (ref.get(link.target_issue_id) as Ref | undefined) ?? null,
    }))
    .filter(
      (link) =>
        (!link.source || visible.has(link.source.project_id)) &&
        (!link.target || visible.has(link.target.project_id)),
    );
}

export function addLink(
  userId: string,
  issueId: string,
  input: { sourceId?: unknown; targetId?: unknown; type?: unknown },
) {
  const sourceId = String(input.sourceId ?? "");
  const targetId = String(input.targetId ?? "");
  if (sourceId !== issueId && targetId !== issueId) throw badRequest("The link must involve this issue.");
  const type = (input.type ?? "blocks") as IssueLinkType;
  if (!LINK_TYPES.includes(type)) throw badRequest("Unknown link type.");
  const source = requireIssueAccess(userId, sourceId, "write");
  const target = requireIssueAccess(userId, targetId);
  if (source.workspaceId !== target.workspaceId) {
    throw badRequest("Both issues must be in the same workspace.");
  }
  if (sourceId === targetId) throw badRequest("An issue can't link to itself.");
  try {
    getDb()
      .prepare(
        "insert into issue_links (id, source_issue_id, target_issue_id, link_type, created_by, created_at) values (?, ?, ?, ?, ?, ?)",
      )
      .run(newId(), sourceId, targetId, type, userId, now());
  } catch (error) {
    fromSqliteError(error, "These issues are already linked.");
  }
  publish({ workspaceId: source.workspaceId, topics: [`issue:${sourceId}`, `issue:${targetId}`] });
}

export function removeLink(userId: string, linkId: string) {
  const link = getDb().prepare("select * from issue_links where id = ?").get(linkId) as
    | { source_issue_id: string; target_issue_id: string }
    | undefined;
  if (!link) throw notFound();
  const { workspaceId } = requireIssueAccess(userId, link.source_issue_id, "write");
  getDb().prepare("delete from issue_links where id = ?").run(linkId);
  publish({
    workspaceId,
    topics: [`issue:${link.source_issue_id}`, `issue:${link.target_issue_id}`],
  });
}

// ---------------------------------------------------------------------------
// Time tracking
// ---------------------------------------------------------------------------
export function listTimeEntries(userId: string, issueId: string) {
  requireIssueAccess(userId, issueId);
  const rows = getDb()
    .prepare(
      `select t.*, u.full_name from time_entries t left join users u on u.id = t.user_id
       where t.issue_id = ? order by t.created_at desc`,
    )
    .all(issueId) as (TimeEntry & { full_name: string | null })[];
  return rows.map(({ full_name, ...entry }) => ({
    ...entry,
    user: full_name === null ? null : { full_name },
  }));
}

export function addTimeEntry(
  userId: string,
  issueId: string,
  input: { minutes?: unknown; note?: unknown },
) {
  const { workspaceId } = requireIssueAccess(userId, issueId, "write");
  const minutes = Number(input.minutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw badRequest("Minutes must be a whole number from 1 to 1440.");
  }
  const note = String(input.note ?? "").trim().slice(0, 500) || null;
  getDb()
    .prepare(
      "insert into time_entries (id, issue_id, user_id, minutes, note, created_at) values (?, ?, ?, ?, ?, ?)",
    )
    .run(newId(), issueId, userId, minutes, note, now());
  publish({ workspaceId, topics: [`issue:${issueId}`] });
}

// ---------------------------------------------------------------------------
// Activity feed
// ---------------------------------------------------------------------------
export function listActivities(userId: string, workspaceId: string, limit = 12) {
  requireMember(userId, workspaceId);
  const visible = visibleProjectIds(userId, workspaceId);
  const rows = (
    getDb()
      .prepare("select * from activities where workspace_id = ? order by created_at desc, rowid desc limit ?")
      .all(workspaceId, 300) as (Omit<Activity, "details"> & { details: string })[]
  )
    .filter((r) => !r.project_id || visible.has(r.project_id))
    .slice(0, Math.min(Math.max(limit, 1), 100));
  const profiles = profilesById(rows.map((r) => r.actor_id));
  return rows.map((r) => ({ ...toActivity(r), actor: profiles.get(r.actor_id) ?? null }));
}

/** "moved to Done, reassigned" — a short human line for alerts. */
function describeChanges(projectId: string, changes: Record<string, { from: unknown; to: unknown }>) {
  const parts: string[] = [];
  if (changes.status) parts.push(`moved to ${requireStatus(projectId, String(changes.status.to)).name}`);
  if (changes.assignee_id) parts.push(changes.assignee_id.to ? "reassigned" : "unassigned");
  if (changes.priority) parts.push(`priority set to ${String(changes.priority.to)}`);
  if (changes.title) parts.push("renamed");
  return parts.join(", ") || "updated";
}
