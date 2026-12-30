import { exec, json, many, newId, now, one } from "@/server/db";
import { publish } from "@/server/events";
import { toProfile, type UserRow } from "@/server/mappers";
import { membersWhoCanSee, requireIssueAccess, requireMember, visibleProjectIds } from "@/server/permissions";
import type { Profile } from "@/lib/database.types";

export type NotificationKind = "assigned" | "mentioned" | "commented" | "status_changed";

export async function subscribe(issueId: string, userIds: string[]) {
  if (userIds.length === 0) return;
  await exec(
    "insert into projectflow.issue_subscribers (issue_id, user_id) select $1, unnest($2::text[]) on conflict do nothing",
    [issueId, [...new Set(userIds)]],
  );
}

export async function unsubscribe(issueId: string, userId: string) {
  await exec("delete from projectflow.issue_subscribers where issue_id = $1 and user_id = $2", [
    issueId,
    userId,
  ]);
}

export async function isSubscribed(userId: string, issueId: string) {
  await requireIssueAccess(userId, issueId);
  return Boolean(
    await one("select 1 from projectflow.issue_subscribers where issue_id = $1 and user_id = $2", [
      issueId,
      userId,
    ]),
  );
}

export async function setSubscribed(userId: string, issueId: string, on: boolean) {
  await requireIssueAccess(userId, issueId);
  if (on) await subscribe(issueId, [userId]);
  else await unsubscribe(issueId, userId);
  return { subscribed: on };
}

async function subscribers(issueId: string): Promise<string[]> {
  return (
    await many<{
      user_id: string;
    }>("select user_id from projectflow.issue_subscribers where issue_id = $1", [issueId])
  ).map((r) => r.user_id);
}

/**
 * `@handle` mentions: a handle matches a workspace member's email name (the
 * part before @) or their full name without spaces, case-insensitively.
 */
export async function findMentions(workspaceId: string, text: string): Promise<string[]> {
  const handles = new Set(
    [...text.matchAll(/(^|[\s(])@([a-zA-Z0-9._-]{2,64})/g)].map((m) => m[2].toLowerCase()),
  );
  if (handles.size === 0) return [];
  const members = await many<{ id: string; email: string; full_name: string }>(
    `select u.id, u.email, u.full_name from projectflow.workspace_members m join projectflow.users u on u.id = m.user_id
       where m.workspace_id = $1`,
    [workspaceId],
  );
  return members
    .filter((m) => {
      const local = m.email.split("@")[0].toLowerCase();
      const compact = m.full_name.replace(/\s+/g, "").toLowerCase();
      return handles.has(local) || (compact.length > 1 && handles.has(compact));
    })
    .map((m) => m.id);
}

/** Write one notification per recipient (never to the actor) and ping their inbox. */
export async function notify(input: {
  workspaceId: string;
  issueId: string;
  actorId: string;
  kind: NotificationKind;
  recipients: string[];
  data?: Record<string, unknown>;
}) {
  const recipients = [...new Set(input.recipients)].filter((id) => id !== input.actorId);
  if (recipients.length === 0) return;
  const issue = await one<{ project_id: string }>("select project_id from projectflow.issues where id = $1", [
    input.issueId,
  ]);
  if (!issue) return;
  // Never notify someone about an issue in a private project they can't see.
  const allowed = await membersWhoCanSee(input.workspaceId, [issue.project_id]);
  const unique = recipients.filter((id) => allowed.has(id));
  if (unique.length === 0) return;
  await exec(
    `insert into projectflow.notifications (id, user_id, workspace_id, issue_id, actor_id, kind, data, created_at)
     select n.id, n.user_id, $1, $2, $3, $4, $5, $6 from unnest($7::text[], $8::text[]) as n (id, user_id)`,
    [
      input.workspaceId,
      input.issueId,
      input.actorId,
      input.kind,
      json(input.data ?? {}),
      now(),
      unique.map(() => newId()),
      unique,
    ],
  );
  publish({ workspaceId: input.workspaceId, topics: unique.map((id) => `inbox:${id}`) });
}

/** Recipients for an event on an issue: its subscribers plus anyone extra. */
export async function subscribersOf(issueId: string, extra: (string | null | undefined)[] = []) {
  return [...(await subscribers(issueId)), ...extra.filter((id): id is string => Boolean(id))];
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

export async function listInbox(userId: string, workspaceId: string, limit = 50): Promise<InboxItem[]> {
  await requireMember(userId, workspaceId);
  const rows = await many<{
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
  }>(
    `select n.*, i.title, i.number, i.project_id, p.key as project_key
       from projectflow.notifications n
       left join projectflow.issues i on i.id = n.issue_id
       left join projectflow.projects p on p.id = i.project_id
       where n.user_id = $1 and n.workspace_id = $2
       order by n.created_at desc, n.id desc limit $3`,
    [userId, workspaceId, Math.min(Math.max(limit, 1), 200)],
  );
  const actorIds = [...new Set(rows.map((r) => r.actor_id).filter(Boolean))] as string[];
  const actors = new Map<string, Profile>();
  if (actorIds.length) {
    const users = await many<UserRow>("select * from projectflow.users where id = any($1::text[])", [
      actorIds,
    ]);
    users.forEach((u) => actors.set(u.id, toProfile(u)));
  }
  // Hide notifications about projects the user can no longer see.
  const visible = await visibleProjectIds(userId, workspaceId);
  return rows
    .filter((r) => !r.project_id || visible.has(r.project_id))
    .map((r) => ({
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

export async function unreadCount(userId: string, workspaceId: string) {
  await requireMember(userId, workspaceId);
  const visible = await visibleProjectIds(userId, workspaceId);
  const rows = await many<{ project_id: string | null }>(
    `select i.project_id from projectflow.notifications n left join projectflow.issues i on i.id = n.issue_id
       where n.user_id = $1 and n.workspace_id = $2 and n.read_at is null`,
    [userId, workspaceId],
  );
  return { unread: rows.filter((r) => !r.project_id || visible.has(r.project_id)).length };
}

export async function markRead(userId: string, workspaceId: string, ids: unknown) {
  await requireMember(userId, workspaceId);

  if (ids === "all") {
    await exec(
      "update projectflow.notifications set read_at = $1 where user_id = $2 and workspace_id = $3 and read_at is null",
      [now(), userId, workspaceId],
    );
  } else if (Array.isArray(ids)) {
    await exec(
      "update projectflow.notifications set read_at = $1 where id = any($2::text[]) and user_id = $3 and read_at is null",
      [now(), ids.slice(0, 200).map(String), userId],
    );
  }
  publish({ workspaceId, topics: [`inbox:${userId}`] });
  return await unreadCount(userId, workspaceId);
}

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
