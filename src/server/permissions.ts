/**
 * Who may do what. Every service function checks access through these helpers
 * before it reads or writes a row. They are all async: a check that isn't
 * awaited doesn't check anything, so ESLint fails on unawaited promises.
 */
import { many, one } from "@/server/db";
import { forbidden, notFound } from "@/server/errors";
import type { WorkspaceRole } from "@/lib/database.types";

export async function workspaceRole(userId: string, workspaceId: string): Promise<WorkspaceRole | null> {
  const row = await one<{ role: WorkspaceRole }>(
    "select role from projectflow.workspace_members where workspace_id = $1 and user_id = $2",
    [workspaceId, userId],
  );
  return row?.role ?? null;
}

/** Owners and admins. */
export const canAdminister = (role: WorkspaceRole | null) => role === "owner" || role === "admin";

/** Everyone except viewers. */
export const canWrite = (role: WorkspaceRole | null) =>
  role === "owner" || role === "admin" || role === "member";

type Need = "read" | "write" | "admin";

function checkNeed(role: WorkspaceRole, need: Need) {
  if (need === "write" && !canWrite(role)) throw forbidden("Viewers can't make changes.");
  if (need === "admin" && !canAdminister(role)) {
    throw forbidden("Only workspace owners and admins can do that.");
  }
}

/**
 * Members can see a workspace; anyone else gets a 404 rather than a 403, so
 * the API doesn't reveal which workspaces exist.
 */
export async function requireMember(
  userId: string,
  workspaceId: string,
  need: Need = "read",
): Promise<WorkspaceRole> {
  const role = await workspaceRole(userId, workspaceId);
  if (!role) throw notFound();
  checkNeed(role, need);
  return role;
}

export const requireWriter = (userId: string, workspaceId: string) =>
  requireMember(userId, workspaceId, "write");

export const requireAdmin = (userId: string, workspaceId: string) =>
  requireMember(userId, workspaceId, "admin");

export async function projectWorkspace(projectId: string): Promise<string> {
  const row = await one<{ workspace_id: string }>(
    "select workspace_id from projectflow.projects where id = $1",
    [projectId],
  );
  if (!row) throw notFound();
  return row.workspace_id;
}

// ---------------------------------------------------------------------------
// Private projects
//
// A project is either open to the whole workspace or private. A private
// project is visible only to its members and to workspace owners and admins;
// to anyone else it behaves as if it didn't exist (404).
// ---------------------------------------------------------------------------
export type ProjectVisibility = "workspace" | "private";

interface AccessRow {
  workspace_id: string;
  project_id: string;
  visibility: ProjectVisibility;
  /** null when the user isn't in the workspace. */
  role: WorkspaceRole | null;
  in_project: boolean;
}

const ACCESS_COLUMNS = `p.workspace_id, p.id as project_id, p.visibility, m.role, pm.user_id is not null as in_project`;
const ACCESS_JOINS = `
  left join projectflow.workspace_members m on m.workspace_id = p.workspace_id and m.user_id = $2
  left join projectflow.project_members pm on pm.project_id = p.id and pm.user_id = $2`;

const projectAccess = (userId: string, projectId: string) =>
  one<AccessRow>(`select ${ACCESS_COLUMNS} from projectflow.projects p ${ACCESS_JOINS} where p.id = $1`, [
    projectId,
    userId,
  ]);

const issueAccess = (userId: string, issueId: string) =>
  one<AccessRow>(
    `select ${ACCESS_COLUMNS} from projectflow.issues i
     join projectflow.projects p on p.id = i.project_id ${ACCESS_JOINS} where i.id = $1`,
    [issueId, userId],
  );

function canSee(row: AccessRow | undefined): row is AccessRow & { role: WorkspaceRole } {
  if (!row?.role) return false;
  return row.visibility === "workspace" || canAdminister(row.role) || row.in_project;
}

function requireAccess(row: AccessRow | undefined, need: Need) {
  if (!canSee(row)) throw notFound();
  checkNeed(row.role, need);
  return { role: row.role, workspaceId: row.workspace_id, projectId: row.project_id };
}

export async function isProjectMember(userId: string, projectId: string): Promise<boolean> {
  const row = await one("select 1 from projectflow.project_members where project_id = $1 and user_id = $2", [
    projectId,
    userId,
  ]);
  return row !== undefined;
}

export async function canSeeProject(userId: string, projectId: string): Promise<boolean> {
  return canSee(await projectAccess(userId, projectId));
}

/** Checks access to a project; private projects 404 for non-members. */
export async function requireProjectAccess(userId: string, projectId: string, need: Need = "read") {
  return requireAccess(await projectAccess(userId, projectId), need);
}

/** Checks access to an issue through its project. */
export async function requireIssueAccess(userId: string, issueId: string, need: Need = "read") {
  return requireAccess(await issueAccess(userId, issueId), need);
}

/**
 * Ids of the projects in a workspace that the user can see. Use it to filter
 * workspace-wide lists (all issues, search, activity, inbox).
 */
export async function visibleProjectIds(userId: string, workspaceId: string): Promise<Set<string>> {
  const rows = await many<{ id: string }>(
    `select p.id from projectflow.projects p
     join projectflow.workspace_members m on m.workspace_id = p.workspace_id and m.user_id = $2
     where p.workspace_id = $1
       and (p.visibility = 'workspace' or m.role in ('owner', 'admin')
         or exists (select 1 from projectflow.project_members pm where pm.project_id = p.id and pm.user_id = $2))`,
    [workspaceId, userId],
  );
  return new Set(rows.map((r) => r.id));
}

/** The workspace's members who can see every one of these projects. */
export async function membersWhoCanSee(workspaceId: string, projectIds: string[]): Promise<Set<string>> {
  const rows = await many<{ user_id: string }>(
    `select m.user_id from projectflow.workspace_members m
     where m.workspace_id = $1
       and (m.role in ('owner', 'admin') or not exists (
         select 1 from projectflow.projects p
         where p.id = any($2::text[]) and p.visibility <> 'workspace'
           and not exists (select 1 from projectflow.project_members pm where pm.project_id = p.id and pm.user_id = m.user_id)))`,
    [workspaceId, projectIds],
  );
  return new Set(rows.map((r) => r.user_id));
}
