import { getDb, newId, now } from "@/server/db";
import { badRequest, conflict, forbidden, fromSqliteError, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { seedDefaultStatuses, statusesForWorkspace } from "@/server/statuses";
import { toProfile, type UserRow } from "@/server/mappers";
import { labelsOf } from "@/server/labels";
import {
  canAdminister,
  isProjectMember,
  requireAdmin,
  requireMember,
  requireProjectAccess,
  requireWriter,
  visibleProjectIds,
  workspaceRole,
  type ProjectVisibility,
} from "@/server/permissions";
import type {
  MemberWithProfile,
  Project,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
} from "@/lib/database.types";

export const RESERVED_SLUGS = new Set([
  "login",
  "register",
  "auth",
  "setup",
  "onboarding",
  "api",
  "settings",
  "admin",
  "slack",
  "invite",
]);

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const KEY_RE = /^[A-Z][A-Z0-9]{1,9}$/;
const ROLES_BELOW_OWNER = ["admin", "member", "viewer"] as const;

function cleanName(value: unknown, label: string) {
  const name = String(value ?? "").trim();
  if (name.length < 1 || name.length > 100) {
    throw badRequest(`${label} must be 1 to 100 characters.`);
  }
  return name;
}

export function slugFrom(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

// ---------------------------------------------------------------------------
// Workspaces
// ---------------------------------------------------------------------------
export function createWorkspace(userId: string, nameInput: unknown, slugInput?: unknown) {
  const db = getDb();
  const name = cleanName(nameInput, "Workspace name");
  const slug = String(slugInput ?? "").trim() || slugFrom(name);
  if (!SLUG_RE.test(slug)) {
    throw badRequest("Workspace URL can use lowercase letters, numbers and dashes.");
  }
  if (RESERVED_SLUGS.has(slug)) throw badRequest("That workspace URL is reserved.");

  const id = newId();
  const ts = now();
  try {
    db.transaction(() => {
      db.prepare(
        "insert into workspaces (id, name, slug, created_by, created_at, updated_at) values (?, ?, ?, ?, ?, ?)",
      ).run(id, name, slug, userId, ts, ts);
      db.prepare(
        "insert into workspace_members (id, workspace_id, user_id, role, joined_at) values (?, ?, ?, 'owner', ?)",
      ).run(newId(), id, userId, ts);
    })();
  } catch (error) {
    fromSqliteError(error, "That workspace URL is already taken.");
  }
  return getWorkspace(id);
}

function getWorkspace(id: string): Workspace {
  const row = getDb().prepare("select * from workspaces where id = ?").get(id) as
    | Workspace
    | undefined;
  if (!row) throw notFound();
  return row;
}

export function renameWorkspace(userId: string, workspaceId: string, nameInput: unknown) {
  requireAdmin(userId, workspaceId);
  const name = cleanName(nameInput, "Workspace name");
  getDb()
    .prepare("update workspaces set name = ?, updated_at = ? where id = ?")
    .run(name, now(), workspaceId);
  return getWorkspace(workspaceId);
}

export function deleteWorkspace(userId: string, workspaceId: string) {
  const role = requireMember(userId, workspaceId);
  if (role !== "owner") throw forbidden("Only the workspace owner can delete it.");
  getDb().prepare("delete from workspaces where id = ?").run(workspaceId);
}

export function leaveWorkspace(userId: string, workspaceId: string) {
  const role = requireMember(userId, workspaceId);
  if (role === "owner") {
    throw forbidden("The owner can't leave. Delete the workspace instead.");
  }
  getDb()
    .prepare("delete from workspace_members where workspace_id = ? and user_id = ?")
    .run(workspaceId, userId);
  dropProjectMemberships(workspaceId, userId);
}

function dropProjectMemberships(workspaceId: string, userId: string) {
  getDb()
    .prepare(
      "delete from project_members where user_id = ? and project_id in (select id from projects where workspace_id = ?)",
    )
    .run(userId, workspaceId);
}

/** Everything the workspace layout needs, or null when the user has no access. */
export function loadWorkspaceContext(user: UserRow, slug: string) {
  const db = getDb();
  const workspace = db.prepare("select * from workspaces where slug = ?").get(slug) as
    | Workspace
    | undefined;
  if (!workspace) return null;
  const role = workspaceRole(user.id, workspace.id);
  if (!role) return null;

  const visible = visibleProjectIds(user.id, workspace.id);
  const projects = (
    db
      .prepare(
        "select * from projects where workspace_id = ? and status = 'active' order by created_at asc",
      )
      .all(workspace.id) as Project[]
  ).filter((p) => visible.has(p.id));
  const allStatuses = statusesForWorkspace(workspace.id);
  const statuses = Object.fromEntries(Object.entries(allStatuses).filter(([id]) => visible.has(id)));

  const workspaces = db
    .prepare(
      `select w.* from workspaces w join workspace_members m on m.workspace_id = w.id
       where m.user_id = ? order by w.name collate nocase`,
    )
    .all(user.id) as Workspace[];

  return {
    workspace,
    role,
    profile: toProfile(user),
    projects,
    workspaces,
    members: listMembers(workspace.id),
    statuses,
    labels: labelsOf(workspace.id),
    isInstanceAdmin: Boolean(user.is_instance_admin),
  };
}

export function latestWorkspaceSlug(userId: string): string | null {
  const row = getDb()
    .prepare(
      `select w.slug from workspace_members m join workspaces w on w.id = m.workspace_id
       where m.user_id = ? order by m.joined_at desc limit 1`,
    )
    .get(userId) as { slug: string } | undefined;
  return row?.slug ?? null;
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------
function listMembers(workspaceId: string): MemberWithProfile[] {
  const rows = getDb()
    .prepare(
      `select m.*, u.id as u_id, u.email, u.full_name, u.avatar_url, u.created_at as u_created_at, u.updated_at as u_updated_at
       from workspace_members m join users u on u.id = m.user_id
       where m.workspace_id = ? order by m.joined_at asc`,
    )
    .all(workspaceId) as (WorkspaceMember & {
    u_id: string;
    email: string;
    full_name: string;
    avatar_url: string | null;
    u_created_at: string;
    u_updated_at: string;
  })[];
  return rows.map((r) => ({
    id: r.id,
    workspace_id: r.workspace_id,
    user_id: r.user_id,
    role: r.role,
    joined_at: r.joined_at,
    profile: {
      id: r.u_id,
      email: r.email,
      full_name: r.full_name,
      avatar_url: r.avatar_url,
      created_at: r.u_created_at,
      updated_at: r.u_updated_at,
    },
  }));
}

function getMember(memberId: string): WorkspaceMember {
  const row = getDb().prepare("select * from workspace_members where id = ?").get(memberId) as
    | WorkspaceMember
    | undefined;
  if (!row) throw notFound();
  return row;
}

export function changeMemberRole(userId: string, memberId: string, roleInput: unknown) {
  const member = getMember(memberId);
  requireAdmin(userId, member.workspace_id);
  if (member.role === "owner") throw forbidden("The owner's role can't be changed.");
  if (!ROLES_BELOW_OWNER.includes(roleInput as (typeof ROLES_BELOW_OWNER)[number])) {
    throw badRequest("Pick admin, member or viewer.");
  }
  getDb()
    .prepare("update workspace_members set role = ? where id = ?")
    .run(roleInput, memberId);
  publish({ workspaceId: member.workspace_id, topics: [`workspace:${member.workspace_id}`] });
}

export function removeMember(userId: string, memberId: string) {
  const member = getMember(memberId);
  const role = requireMember(userId, member.workspace_id);
  const isSelf = member.user_id === userId;
  if (member.role === "owner") throw forbidden("The owner can't be removed.");
  if (!isSelf && !canAdminister(role)) throw forbidden();
  getDb().prepare("delete from workspace_members where id = ?").run(memberId);
  dropProjectMemberships(member.workspace_id, member.user_id);
  publish({ workspaceId: member.workspace_id, topics: [`workspace:${member.workspace_id}`] });
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------
export function listInvites(userId: string, workspaceId: string): WorkspaceInvite[] {
  requireAdmin(userId, workspaceId);
  return getDb()
    .prepare("select * from workspace_invites where workspace_id = ? order by created_at desc")
    .all(workspaceId) as WorkspaceInvite[];
}

export function createInvite(
  userId: string,
  workspaceId: string,
  input: { email?: unknown; role?: unknown },
) {
  requireAdmin(userId, workspaceId);
  const email = String(input.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest("Please enter a valid email.");
  const role = (input.role ?? "member") as WorkspaceRole;
  if (!ROLES_BELOW_OWNER.includes(role as (typeof ROLES_BELOW_OWNER)[number])) {
    throw badRequest("Pick admin, member or viewer.");
  }
  const existingMember = getDb()
    .prepare(
      `select 1 from workspace_members m join users u on u.id = m.user_id
       where m.workspace_id = ? and u.email = ?`,
    )
    .get(workspaceId, email);
  if (existingMember) throw conflict("That person is already a member.");
  const id = newId();
  try {
    getDb()
      .prepare(
        "insert into workspace_invites (id, workspace_id, email, role, invited_by, created_at) values (?, ?, ?, ?, ?, ?)",
      )
      .run(id, workspaceId, email, role, userId, now());
  } catch (error) {
    fromSqliteError(error, "An invite for that email already exists.");
  }
  return getDb().prepare("select * from workspace_invites where id = ?").get(id) as WorkspaceInvite;
}

export function revokeInvite(user: UserRow, inviteId: string) {
  const invite = getDb().prepare("select * from workspace_invites where id = ?").get(inviteId) as
    | WorkspaceInvite
    | undefined;
  if (!invite) throw notFound();
  const isInvitee = invite.email.toLowerCase() === user.email.toLowerCase();
  if (!isInvitee) requireAdmin(user.id, invite.workspace_id);
  getDb().prepare("delete from workspace_invites where id = ?").run(inviteId);
}

/**
 * What an invite link shows before sign-up. The invite id is a random UUID,
 * so the link itself is the secret; it reveals only the workspace name and
 * the invited email.
 */
export function invitePreview(inviteId: string) {
  const row = getDb()
    .prepare(
      `select i.email, i.role, w.name from workspace_invites i
       join workspaces w on w.id = i.workspace_id where i.id = ?`,
    )
    .get(inviteId) as { email: string; role: WorkspaceRole; name: string } | undefined;
  if (!row) throw notFound("This invite link is no longer valid.");
  return { email: row.email, role: row.role, workspace: { name: row.name } };
}

/** Invites addressed to the signed-in user's email. */
export function myInvites(user: UserRow) {
  const rows = getDb()
    .prepare(
      `select i.id, i.role, w.id as workspace_id, w.name, w.slug
       from workspace_invites i join workspaces w on w.id = i.workspace_id
       where i.email = ? order by i.created_at desc`,
    )
    .all(user.email) as {
    id: string;
    role: WorkspaceRole;
    workspace_id: string;
    name: string;
    slug: string;
  }[];
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    workspace: { id: r.workspace_id, name: r.name, slug: r.slug },
  }));
}

export function acceptInvite(user: UserRow, inviteId: string) {
  const db = getDb();
  const invite = db.prepare("select * from workspace_invites where id = ?").get(inviteId) as
    | WorkspaceInvite
    | undefined;
  if (!invite) throw notFound("Invite not found.");
  if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
    throw forbidden("That invite is for a different email.");
  }
  db.transaction(() => {
    db.prepare(
      `insert into workspace_members (id, workspace_id, user_id, role, joined_at)
       values (?, ?, ?, ?, ?) on conflict (workspace_id, user_id) do nothing`,
    ).run(newId(), invite.workspace_id, user.id, invite.role, now());
    db.prepare("delete from workspace_invites where id = ?").run(inviteId);
  })();
  publish({ workspaceId: invite.workspace_id, topics: [`workspace:${invite.workspace_id}`] });
  return getWorkspace(invite.workspace_id);
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
export function createProject(
  userId: string,
  workspaceId: string,
  input: { name?: unknown; key?: unknown; description?: unknown; visibility?: unknown },
): Project {
  requireWriter(userId, workspaceId);
  const visibility = cleanVisibility(input.visibility ?? "workspace");
  const name = cleanName(input.name, "Project name");
  const key = String(input.key ?? "").trim().toUpperCase();
  if (!KEY_RE.test(key)) {
    throw badRequest("Key must be 2–10 characters: letters and digits, starting with a letter.");
  }
  const description = String(input.description ?? "").trim() || null;
  const id = newId();
  const ts = now();
  try {
    getDb()
      .prepare(
        `insert into projects (id, workspace_id, key, name, description, lead_id, visibility, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, workspaceId, key, name, description, userId, visibility, ts, ts);
  } catch (error) {
    fromSqliteError(error, `Key "${key}" is already used in this workspace.`);
  }
  seedDefaultStatuses(id);
  // The creator is always a member, so a private project never starts empty.
  addMemberRow(id, userId);
  publish({ workspaceId, topics: [`workspace:${workspaceId}`] });
  return getDb().prepare("select * from projects where id = ?").get(id) as Project;
}

const VISIBILITIES: ProjectVisibility[] = ["workspace", "private"];

function cleanVisibility(value: unknown): ProjectVisibility {
  if (!VISIBILITIES.includes(value as ProjectVisibility)) {
    throw badRequest('Visibility must be "workspace" or "private".');
  }
  return value as ProjectVisibility;
}

function addMemberRow(projectId: string, userId: string) {
  getDb()
    .prepare("insert into project_members (project_id, user_id, created_at) values (?, ?, ?) on conflict do nothing")
    .run(projectId, userId, now());
}

function projectById(projectId: string): Project {
  const row = getDb().prepare("select * from projects where id = ?").get(projectId) as Project | undefined;
  if (!row) throw notFound();
  return row;
}

/** Workspace admins, and the project's lead, manage a project's settings and members. */
function requireProjectManager(userId: string, projectId: string) {
  const { role, workspaceId } = requireProjectAccess(userId, projectId, "write");
  const project = projectById(projectId);
  if (!canAdminister(role) && project.lead_id !== userId) {
    throw forbidden("Only workspace admins and the project lead can change this project.");
  }
  return { workspaceId, project };
}

export function updateProject(
  userId: string,
  projectId: string,
  input: { name?: unknown; description?: unknown; visibility?: unknown; lead_id?: unknown },
): Project {
  const { workspaceId, project } = requireProjectManager(userId, projectId);
  const db = getDb();
  const next = {
    name: input.name === undefined ? project.name : cleanName(input.name, "Project name"),
    description:
      input.description === undefined ? project.description : String(input.description ?? "").trim() || null,
    visibility:
      input.visibility === undefined ? (project as Project & { visibility: ProjectVisibility }).visibility : cleanVisibility(input.visibility),
    lead_id: project.lead_id,
  };
  if (input.lead_id !== undefined) {
    const leadId = input.lead_id === null ? null : String(input.lead_id);
    if (leadId && !workspaceRole(leadId, workspaceId)) throw badRequest("The lead must be a workspace member.");
    next.lead_id = leadId;
  }
  db.transaction(() => {
    db.prepare(
      "update projects set name = ?, description = ?, visibility = ?, lead_id = ?, updated_at = ? where id = ?",
    ).run(next.name, next.description, next.visibility, next.lead_id, now(), projectId);
    // Whoever makes a project private, and its lead, stay in it.
    if (next.visibility === "private") {
      addMemberRow(projectId, userId);
      if (next.lead_id) addMemberRow(projectId, next.lead_id);
    }
  })();
  publish({ workspaceId, projectId, topics: [`workspace:${workspaceId}`, `project:${projectId}`] });
  return projectById(projectId);
}

export function listProjectMembers(userId: string, projectId: string) {
  requireProjectAccess(userId, projectId);
  const rows = getDb()
    .prepare(
      `select u.*, pm.created_at as added_at from project_members pm join users u on u.id = pm.user_id
       where pm.project_id = ? order by u.full_name collate nocase`,
    )
    .all(projectId) as (UserRow & { added_at: string })[];
  return rows.map((row) => ({ ...toProfile(row), added_at: row.added_at }));
}

export function addProjectMember(userId: string, projectId: string, input: { user_id?: unknown }) {
  const { workspaceId } = requireProjectManager(userId, projectId);
  const memberId = String(input.user_id ?? "");
  if (!workspaceRole(memberId, workspaceId)) throw badRequest("Only workspace members can join a project.");
  addMemberRow(projectId, memberId);
  publish({ workspaceId, projectId, topics: [`workspace:${workspaceId}`, `project:${projectId}`] });
  return listProjectMembers(userId, projectId);
}

export function removeProjectMember(userId: string, projectId: string, memberId: string) {
  const isSelf = memberId === userId;
  const { workspaceId } = isSelf
    ? requireProjectAccess(userId, projectId)
    : requireProjectManager(userId, projectId);
  if (!isProjectMember(memberId, projectId)) throw notFound();
  getDb().prepare("delete from project_members where project_id = ? and user_id = ?").run(projectId, memberId);
  publish({ workspaceId, projectId, topics: [`workspace:${workspaceId}`, `project:${projectId}`] });
  return { removed: true };
}
