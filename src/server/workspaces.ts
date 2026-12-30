import { exec, many, newId, now, one, transaction } from "@/server/db";
import { badRequest, conflict, forbidden, fromDbError, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { lockProject, seedDefaultStatuses, statusesForWorkspace } from "@/server/statuses";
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
export async function createWorkspace(userId: string, nameInput: unknown, slugInput?: unknown) {
  const name = cleanName(nameInput, "Workspace name");
  const slug = String(slugInput ?? "").trim() || slugFrom(name);
  if (!SLUG_RE.test(slug)) {
    throw badRequest("Workspace URL can use lowercase letters, numbers and dashes.");
  }
  if (RESERVED_SLUGS.has(slug)) throw badRequest("That workspace URL is reserved.");

  const id = newId();
  const ts = now();
  try {
    await transaction(async () => {
      await exec(
        "insert into projectflow.workspaces (id, name, slug, created_by, created_at, updated_at) values ($1, $2, $3, $4, $5, $6)",
        [id, name, slug, userId, ts, ts],
      );
      await exec(
        "insert into projectflow.workspace_members (id, workspace_id, user_id, role, joined_at) values ($1, $2, $3, 'owner', $4)",
        [newId(), id, userId, ts],
      );
    });
  } catch (error) {
    fromDbError(error, "That workspace URL is already taken.");
  }
  return await getWorkspace(id);
}

async function getWorkspace(id: string): Promise<Workspace> {
  const row = await one<Workspace>("select * from projectflow.workspaces where id = $1", [id]);
  if (!row) throw notFound();
  return row;
}

export async function renameWorkspace(userId: string, workspaceId: string, nameInput: unknown) {
  await requireAdmin(userId, workspaceId);
  const name = cleanName(nameInput, "Workspace name");
  await exec("update projectflow.workspaces set name = $1, updated_at = $2 where id = $3", [
    name,
    now(),
    workspaceId,
  ]);
  return await getWorkspace(workspaceId);
}

export async function deleteWorkspace(userId: string, workspaceId: string) {
  const role = await requireMember(userId, workspaceId);
  if (role !== "owner") throw forbidden("Only the workspace owner can delete it.");
  await exec("delete from projectflow.workspaces where id = $1", [workspaceId]);
}

export async function leaveWorkspace(userId: string, workspaceId: string) {
  const role = await requireMember(userId, workspaceId);
  if (role === "owner") {
    throw forbidden("The owner can't leave. Delete the workspace instead.");
  }
  await transaction(async () => {
    await exec("delete from projectflow.workspace_members where workspace_id = $1 and user_id = $2", [
      workspaceId,
      userId,
    ]);
    await dropProjectMemberships(workspaceId, userId);
  });
}

async function dropProjectMemberships(workspaceId: string, userId: string) {
  await exec(
    "delete from projectflow.project_members where user_id = $1 and project_id in (select id from projectflow.projects where workspace_id = $2)",
    [userId, workspaceId],
  );
}

/** Everything the workspace layout needs, or null when the user has no access. */
export async function loadWorkspaceContext(user: UserRow, slug: string) {
  const workspace = await one<Workspace>("select * from projectflow.workspaces where slug = $1", [slug]);
  if (!workspace) return null;
  const role = await workspaceRole(user.id, workspace.id);
  if (!role) return null;

  const [visible, allProjects, allStatuses, workspaces, members, labels] = await Promise.all([
    visibleProjectIds(user.id, workspace.id),
    many<Project>(
      "select * from projectflow.projects where workspace_id = $1 and status = 'active' order by created_at asc",
      [workspace.id],
    ),
    statusesForWorkspace(workspace.id),
    many<Workspace>(
      `select w.* from projectflow.workspaces w
       join projectflow.workspace_members m on m.workspace_id = w.id
       where m.user_id = $1 order by lower(w.name), w.name`,
      [user.id],
    ),
    listMembers(workspace.id),
    labelsOf(workspace.id),
  ]);

  return {
    workspace,
    role,
    profile: toProfile(user),
    projects: allProjects.filter((p) => visible.has(p.id)),
    workspaces,
    members,
    statuses: Object.fromEntries(Object.entries(allStatuses).filter(([id]) => visible.has(id))),
    labels,
    isInstanceAdmin: user.is_instance_admin,
  };
}

export async function latestWorkspaceSlug(userId: string): Promise<string | null> {
  const row = await one<{ slug: string }>(
    `select w.slug from projectflow.workspace_members m join projectflow.workspaces w on w.id = m.workspace_id
       where m.user_id = $1 order by m.joined_at desc limit 1`,
    [userId],
  );
  return row?.slug ?? null;
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------
async function listMembers(workspaceId: string): Promise<MemberWithProfile[]> {
  const rows = await many<
    WorkspaceMember & {
      u_id: string;
      email: string;
      full_name: string;
      avatar_url: string | null;
      u_created_at: string;
      u_updated_at: string;
    }
  >(
    `select m.*, u.id as u_id, u.email, u.full_name, u.avatar_url, u.created_at as u_created_at, u.updated_at as u_updated_at
       from projectflow.workspace_members m join projectflow.users u on u.id = m.user_id
       where m.workspace_id = $1 order by m.joined_at asc`,
    [workspaceId],
  );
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

async function getMember(memberId: string): Promise<WorkspaceMember> {
  const row = await one<WorkspaceMember>("select * from projectflow.workspace_members where id = $1", [
    memberId,
  ]);
  if (!row) throw notFound();
  return row;
}

export async function changeMemberRole(userId: string, memberId: string, roleInput: unknown) {
  const member = await getMember(memberId);
  await requireAdmin(userId, member.workspace_id);
  if (member.role === "owner") throw forbidden("The owner's role can't be changed.");
  if (!ROLES_BELOW_OWNER.includes(roleInput as (typeof ROLES_BELOW_OWNER)[number])) {
    throw badRequest("Pick admin, member or viewer.");
  }
  await exec("update projectflow.workspace_members set role = $1 where id = $2", [roleInput, memberId]);
  publish({ workspaceId: member.workspace_id, topics: [`workspace:${member.workspace_id}`] });
}

export async function removeMember(userId: string, memberId: string) {
  const member = await getMember(memberId);
  const role = await requireMember(userId, member.workspace_id);
  const isSelf = member.user_id === userId;
  if (member.role === "owner") throw forbidden("The owner can't be removed.");
  if (!isSelf && !canAdminister(role)) throw forbidden();
  await transaction(async () => {
    await exec("delete from projectflow.workspace_members where id = $1", [memberId]);
    await dropProjectMemberships(member.workspace_id, member.user_id);
  });
  publish({ workspaceId: member.workspace_id, topics: [`workspace:${member.workspace_id}`] });
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------
export async function listInvites(userId: string, workspaceId: string): Promise<WorkspaceInvite[]> {
  await requireAdmin(userId, workspaceId);
  return await many<WorkspaceInvite>(
    "select * from projectflow.workspace_invites where workspace_id = $1 order by created_at desc",
    [workspaceId],
  );
}

export async function createInvite(
  userId: string,
  workspaceId: string,
  input: { email?: unknown; role?: unknown },
) {
  await requireAdmin(userId, workspaceId);
  const email = String(input.email ?? "")
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest("Please enter a valid email.");
  const role = (input.role ?? "member") as WorkspaceRole;
  if (!ROLES_BELOW_OWNER.includes(role as (typeof ROLES_BELOW_OWNER)[number])) {
    throw badRequest("Pick admin, member or viewer.");
  }
  const existingMember = await one(
    `select 1 from projectflow.workspace_members m join projectflow.users u on u.id = m.user_id
       where m.workspace_id = $1 and u.email = $2`,
    [workspaceId, email],
  );
  if (existingMember) throw conflict("That person is already a member.");
  try {
    const invite = await one<WorkspaceInvite>(
      `insert into projectflow.workspace_invites (id, workspace_id, email, role, invited_by, created_at)
       values ($1, $2, $3, $4, $5, $6) returning *`,
      [newId(), workspaceId, email, role, userId, now()],
    );
    return invite!;
  } catch (error) {
    fromDbError(error, "An invite for that email already exists.");
  }
}

export async function revokeInvite(user: UserRow, inviteId: string) {
  const invite = await one<WorkspaceInvite>("select * from projectflow.workspace_invites where id = $1", [
    inviteId,
  ]);
  if (!invite) throw notFound();
  const isInvitee = invite.email.toLowerCase() === user.email.toLowerCase();
  if (!isInvitee) await requireAdmin(user.id, invite.workspace_id);
  await exec("delete from projectflow.workspace_invites where id = $1", [inviteId]);
}

/**
 * What an invite link shows before sign-up. The invite id is a random UUID,
 * so the link itself is the secret; it reveals only the workspace name and
 * the invited email.
 */
export async function invitePreview(inviteId: string) {
  const row = await one<{ email: string; role: WorkspaceRole; name: string }>(
    `select i.email, i.role, w.name from projectflow.workspace_invites i
       join projectflow.workspaces w on w.id = i.workspace_id where i.id = $1`,
    [inviteId],
  );
  if (!row) throw notFound("This invite link is no longer valid.");
  return { email: row.email, role: row.role, workspace: { name: row.name } };
}

/** Invites addressed to the signed-in user's email. */
export async function myInvites(user: UserRow) {
  const rows = await many<{
    id: string;
    role: WorkspaceRole;
    workspace_id: string;
    name: string;
    slug: string;
  }>(
    `select i.id, i.role, w.id as workspace_id, w.name, w.slug
       from projectflow.workspace_invites i join projectflow.workspaces w on w.id = i.workspace_id
       where i.email = $1 order by i.created_at desc`,
    [user.email],
  );
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    workspace: { id: r.workspace_id, name: r.name, slug: r.slug },
  }));
}

export async function acceptInvite(user: UserRow, inviteId: string) {
  const invite = await one<WorkspaceInvite>("select * from projectflow.workspace_invites where id = $1", [
    inviteId,
  ]);
  if (!invite) throw notFound("Invite not found.");
  if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
    throw forbidden("That invite is for a different email.");
  }
  await transaction(async () => {
    // Deleting it first claims it: an invite revoked meanwhile lets nobody in.
    const claimed = await exec("delete from projectflow.workspace_invites where id = $1", [inviteId]);
    if (claimed === 0) throw notFound("Invite not found.");
    await exec(
      `insert into projectflow.workspace_members (id, workspace_id, user_id, role, joined_at)
       values ($1, $2, $3, $4, $5) on conflict (workspace_id, user_id) do nothing`,
      [newId(), invite.workspace_id, user.id, invite.role, now()],
    );
  });
  publish({ workspaceId: invite.workspace_id, topics: [`workspace:${invite.workspace_id}`] });
  return await getWorkspace(invite.workspace_id);
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
export async function createProject(
  userId: string,
  workspaceId: string,
  input: { name?: unknown; key?: unknown; description?: unknown; visibility?: unknown },
): Promise<Project> {
  await requireWriter(userId, workspaceId);
  const visibility = cleanVisibility(input.visibility ?? "workspace");
  const name = cleanName(input.name, "Project name");
  const key = String(input.key ?? "")
    .trim()
    .toUpperCase();
  if (!KEY_RE.test(key)) {
    throw badRequest("Key must be 2–10 characters: letters and digits, starting with a letter.");
  }
  const description = String(input.description ?? "").trim() || null;
  const id = newId();
  const ts = now();
  try {
    await transaction(async () => {
      await exec(
        `insert into projectflow.projects (id, workspace_id, key, name, description, lead_id, visibility, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [id, workspaceId, key, name, description, userId, visibility, ts],
      );
      await seedDefaultStatuses(id);
      // The creator is always a member, so a private project never starts empty.
      await addMemberRow(id, userId);
    });
  } catch (error) {
    fromDbError(error, `Key "${key}" is already used in this workspace.`);
  }
  publish({ workspaceId, topics: [`workspace:${workspaceId}`] });
  return projectById(id);
}

const VISIBILITIES: ProjectVisibility[] = ["workspace", "private"];

function cleanVisibility(value: unknown): ProjectVisibility {
  if (!VISIBILITIES.includes(value as ProjectVisibility)) {
    throw badRequest('Visibility must be "workspace" or "private".');
  }
  return value as ProjectVisibility;
}

async function addMemberRow(projectId: string, userId: string) {
  await exec(
    "insert into projectflow.project_members (project_id, user_id, created_at) values ($1, $2, $3) on conflict do nothing",
    [projectId, userId, now()],
  );
}

async function projectById(projectId: string): Promise<Project> {
  const row = await one<Project>("select * from projectflow.projects where id = $1", [projectId]);
  if (!row) throw notFound();
  return row;
}

/** Workspace admins, and the project's lead, manage a project's settings and members. */
async function requireProjectManager(userId: string, projectId: string) {
  const { role, workspaceId } = await requireProjectAccess(userId, projectId, "write");
  const project = await projectById(projectId);
  if (!canAdminister(role) && project.lead_id !== userId) {
    throw forbidden("Only workspace admins and the project lead can change this project.");
  }
  return { workspaceId, project };
}

export async function updateProject(
  userId: string,
  projectId: string,
  input: { name?: unknown; description?: unknown; visibility?: unknown; lead_id?: unknown },
): Promise<Project> {
  return transaction(async () => {
    // Locked first, so a rename can't undo someone else making it private.
    await lockProject(projectId);
    const { workspaceId, project } = await requireProjectManager(userId, projectId);
    const next = {
      name: input.name === undefined ? project.name : cleanName(input.name, "Project name"),
      description:
        input.description === undefined
          ? project.description
          : String(input.description ?? "").trim() || null,
      visibility: input.visibility === undefined ? project.visibility : cleanVisibility(input.visibility),
      lead_id: project.lead_id,
    };
    if (input.lead_id !== undefined) {
      const leadId = input.lead_id === null ? null : String(input.lead_id);
      if (leadId && !(await workspaceRole(leadId, workspaceId)))
        throw badRequest("The lead must be a workspace member.");
      next.lead_id = leadId;
    }
    await exec(
      "update projectflow.projects set name = $1, description = $2, visibility = $3, lead_id = $4, updated_at = $5 where id = $6",
      [next.name, next.description, next.visibility, next.lead_id, now(), projectId],
    );
    // Whoever makes a project private, and its lead, stay in it.
    if (next.visibility === "private") {
      await addMemberRow(projectId, userId);
      if (next.lead_id) await addMemberRow(projectId, next.lead_id);
    }
    publish({ workspaceId, projectId, topics: [`workspace:${workspaceId}`, `project:${projectId}`] });
    return await projectById(projectId);
  });
}

export async function listProjectMembers(userId: string, projectId: string) {
  await requireProjectAccess(userId, projectId);
  const rows = await many<UserRow & { added_at: string }>(
    `select u.*, pm.created_at as added_at from projectflow.project_members pm join projectflow.users u on u.id = pm.user_id
       where pm.project_id = $1 order by lower(u.full_name), u.email`,
    [projectId],
  );
  return rows.map((row) => ({ ...toProfile(row), added_at: row.added_at }));
}

export async function addProjectMember(userId: string, projectId: string, input: { user_id?: unknown }) {
  const { workspaceId } = await requireProjectManager(userId, projectId);
  const memberId = String(input.user_id ?? "");
  if (!(await workspaceRole(memberId, workspaceId)))
    throw badRequest("Only workspace members can join a project.");
  await addMemberRow(projectId, memberId);
  publish({ workspaceId, projectId, topics: [`workspace:${workspaceId}`, `project:${projectId}`] });
  return await listProjectMembers(userId, projectId);
}

export async function removeProjectMember(userId: string, projectId: string, memberId: string) {
  const isSelf = memberId === userId;
  const { workspaceId } = isSelf
    ? await requireProjectAccess(userId, projectId)
    : await requireProjectManager(userId, projectId);
  if (!(await isProjectMember(memberId, projectId))) throw notFound();
  await exec("delete from projectflow.project_members where project_id = $1 and user_id = $2", [
    projectId,
    memberId,
  ]);
  publish({ workspaceId, projectId, topics: [`workspace:${workspaceId}`, `project:${projectId}`] });
  return { removed: true };
}
