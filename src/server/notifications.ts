import { getDb, newId, now } from "@/server/db";
import { publish } from "@/server/events";
import { toProfile, type UserRow } from "@/server/mappers";
import { canSeeProject, requireIssueAccess, requireMember, visibleProjectIds } from "@/server/permissions";
import type { Profile } from "@/lib/database.types";

export type NotificationKind = "assigned" | "mentioned" | "commented" | "status_changed";

export function subscribe(issueId: string, userId: string) {
  getDb()
    .prepare("insert into issue_subscribers (issue_id, user_id) values (?, ?) on conflict do nothing")
    .run(issueId, userId);
}

export function unsubscribe(issueId: string, userId: string) {
  getDb()
    .prepare("delete from issue_subscribers where issue_id = ? and user_id = ?")
    .run(issueId, userId);
}

export function isSubscribed(userId: string, issueId: string) {
  requireIssueAccess(userId, issueId);
  return Boolean(
    getDb()
      .prepare("select 1 from issue_subscribers where issue_id = ? and user_id = ?")
      .get(issueId, userId),
  );
}

export function setSubscribed(userId: string, issueId: string, on: boolean) {
  requireIssueAccess(userId, issueId);
  if (on) subscribe(issueId, userId);
  else unsubscribe(issueId, userId);
  return { subscribed: on };
}

function subscribers(issueId: string): string[] {
  return (
    getDb().prepare("select user_id from issue_subscribers where issue_id = ?").all(issueId) as {
      user_id: string;
    }[]
  ).map((r) => r.user_id);
}

/**
 * `@handle` mentions: a handle matches a workspace member's email name (the
 * part before @) or their full name without spaces, case-insensitively.
 */
export function findMentions(workspaceId: string, text: string): string[] {
  const handles = new Set(
    [...text.matchAll(/(^|[\s(])@([a-zA-Z0-9._-]{2,64})/g)].map((m) => m[2].toLowerCase()),
  );
  if (handles.size === 0) return [];
  const members = getDb()
    .prepare(
      `select u.id, u.email, u.full_name from workspace_members m join users u on u.id = m.user_id
       where m.workspace_id = ?`,
    )
    .all(workspaceId) as { id: string; email: string; full_name: string }[];
  return members
    .filter((m) => {
      const local = m.email.split("@")[0].toLowerCase();
      const compact = m.full_name.replace(/\s+/g, "").toLowerCase();
      return handles.has(local) || (compact.length > 1 && handles.has(compact));
    })
    .map((m) => m.id);
}

/** Write one notification per recipient (never to the actor) and ping their inbox. */
export function notify(input: {
  workspaceId: string;
  issueId: string;
  actorId: string;
  kind: NotificationKind;
  recipients: string[];
  data?: Record<string, unknown>;
}) {
  const db = getDb();
  const projectId = (
    db.prepare("select project_id from issues where id = ?").get(input.issueId) as { project_id: string } | undefined
  )?.project_id;
  // Never notify someone about an issue in a private project they can't see.
  const unique = [...new Set(input.recipients)].filter(
    (id) => id !== input.actorId && projectId !== undefined && canSeeProject(id, projectId),
  );
  if (unique.length === 0) return;
  const stmt = db.prepare(
    `insert into notifications (id, user_id, workspace_id, issue_id, actor_id, kind, data, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const ts = now();
  for (const userId of unique) {
    stmt.run(newId(), userId, input.workspaceId, input.issueId, input.actorId, input.kind, JSON.stringify(input.data ?? {}), ts);
  }
  publish({ workspaceId: input.workspaceId, topics: unique.map((id) => `inbox:${id}`) });
}

/** Recipients for an event on an issue: its subscribers plus anyone extra. */
export function subscribersOf(issueId: string, extra: (string | null | undefined)[] = []) {
  return [...subscribers(issueId), ...extra.filter((id): id is string => Boolean(id))];
}

export interface InboxItem {
  id: string;
  kind: NotificationKind;
  data: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
  actor: Profile | null;
  issue: { id: string; title: string; number: number; project_key: string; project_id: string } | null;
}

export function listInbox(userId: string, workspaceId: string, limit = 50): InboxItem[] {
  requireMember(userId, workspaceId);
  const rows = getDb()
    .prepare(
      `select n.*, i.title, i.number, i.project_id, p.key as project_key
       from notifications n
       left join issues i on i.id = n.issue_id
       left join projects p on p.id = i.project_id
       where n.user_id = ? and n.workspace_id = ?
       order by n.created_at desc, n.rowid desc limit ?`,
    )
    .all(userId, workspaceId, Math.min(Math.max(limit, 1), 200)) as {
    id: string;
    kind: NotificationKind;
    data: string;
    read_at: string | null;
    created_at: string;
    actor_id: string | null;
    issue_id: string | null;
    title: string | null;
    number: number | null;
    project_id: string | null;
    project_key: string | null;
  }[];
  const actorIds = [...new Set(rows.map((r) => r.actor_id).filter(Boolean))] as string[];
  const actors = new Map<string, Profile>();
  if (actorIds.length) {
    const users = getDb()
      .prepare(`select * from users where id in (${actorIds.map(() => "?").join(",")})`)
      .all(...actorIds) as UserRow[];
    users.forEach((u) => actors.set(u.id, toProfile(u)));
  }
  // Hide notifications about projects the user can no longer see.
  const visible = visibleProjectIds(userId, workspaceId);
  return rows.filter((r) => !r.project_id || visible.has(r.project_id)).map((r) => ({
    id: r.id,
    kind: r.kind,
    data: safeJson(r.data),
    read_at: r.read_at,
    created_at: r.created_at,
    actor: r.actor_id ? (actors.get(r.actor_id) ?? null) : null,
    issue:
      r.issue_id && r.title !== null
        ? {
            id: r.issue_id,
            title: r.title,
            number: r.number ?? 0,
            project_key: r.project_key ?? "",
            project_id: r.project_id ?? "",
          }
        : null,
  }));
}

export function unreadCount(userId: string, workspaceId: string) {
  requireMember(userId, workspaceId);
  const visible = visibleProjectIds(userId, workspaceId);
  const rows = getDb()
    .prepare(
      `select i.project_id from notifications n left join issues i on i.id = n.issue_id
       where n.user_id = ? and n.workspace_id = ? and n.read_at is null`,
    )
    .all(userId, workspaceId) as { project_id: string | null }[];
  return { unread: rows.filter((r) => !r.project_id || visible.has(r.project_id)).length };
}

export function markRead(userId: string, workspaceId: string, ids: unknown) {
  requireMember(userId, workspaceId);
  const db = getDb();
  if (ids === "all") {
    db.prepare(
      "update notifications set read_at = ? where user_id = ? and workspace_id = ? and read_at is null",
    ).run(now(), userId, workspaceId);
  } else if (Array.isArray(ids)) {
    const stmt = db.prepare(
      "update notifications set read_at = ? where id = ? and user_id = ? and read_at is null",
    );
    const ts = now();
    for (const id of ids.slice(0, 200)) stmt.run(ts, String(id), userId);
  }
  publish({ workspaceId, topics: [`inbox:${userId}`] });
  return unreadCount(userId, workspaceId);
}

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
