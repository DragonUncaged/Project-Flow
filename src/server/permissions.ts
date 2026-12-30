/**
 * Who may do what. This replaces the Postgres row-level-security policies in
 * the old supabase/migrations/00002_rls.sql and 00005_rls_hardening_v2.sql:
 * every service function checks access through these helpers before it reads
 * or writes a row.
 */
import { getDb } from "@/server/db";
import { forbidden, notFound } from "@/server/errors";
import type { WorkspaceRole } from "@/lib/database.types";

export function workspaceRole(userId: string, workspaceId: string): WorkspaceRole | null {
  const row = getDb()
    .prepare("select role from workspace_members where workspace_id = ? and user_id = ?")
    .get(workspaceId, userId) as { role: WorkspaceRole } | undefined;
  return row?.role ?? null;
}

export const isMember = (userId: string, workspaceId: string) =>
  workspaceRole(userId, workspaceId) !== null;

/** Owners and admins. */
export const canAdminister = (role: WorkspaceRole | null) =>
  role === "owner" || role === "admin";

/** Everyone except viewers. */
export const canWrite = (role: WorkspaceRole | null) =>
  role === "owner" || role === "admin" || role === "member";

/**
 * Members can see a workspace; anyone else gets a 404 rather than a 403, so
 * the API doesn't reveal which workspaces exist.
 */
export function requireMember(userId: string, workspaceId: string): WorkspaceRole {
  const role = workspaceRole(userId, workspaceId);
  if (!role) throw notFound();
  return role;
}

export function requireWriter(userId: string, workspaceId: string): WorkspaceRole {
  const role = requireMember(userId, workspaceId);
  if (!canWrite(role)) throw forbidden("Viewers can't make changes.");
  return role;
}

export function requireAdmin(userId: string, workspaceId: string): WorkspaceRole {
  const role = requireMember(userId, workspaceId);
  if (!canAdminister(role)) throw forbidden("Only workspace owners and admins can do that.");
  return role;
}

export function projectWorkspace(projectId: string): string {
  const row = getDb()
    .prepare("select workspace_id from projects where id = ?")
    .get(projectId) as { workspace_id: string } | undefined;
  if (!row) throw notFound();
  return row.workspace_id;
}

export function issueWorkspace(issueId: string): { workspaceId: string; projectId: string } {
  const row = getDb()
    .prepare(
      "select p.workspace_id, i.project_id from issues i join projects p on p.id = i.project_id where i.id = ?",
    )
    .get(issueId) as { workspace_id: string; project_id: string } | undefined;
  if (!row) throw notFound();
  return { workspaceId: row.workspace_id, projectId: row.project_id };
}

// ---------------------------------------------------------------------------
// Private projects
//
// A project is either open to the whole workspace or private. A private
// project is visible only to its members and to workspace owners and admins;
// to anyone else it behaves as if it didn't exist (404).
// ---------------------------------------------------------------------------
export type ProjectVisibility = "workspace" | "private";
type Need = "read" | "write" | "admin";

export function isProjectMember(userId: string, projectId: string): boolean {
  return Boolean(
    getDb()
      .prepare("select 1 from project_members where project_id = ? and user_id = ?")
      .get(projectId, userId),
  );
}

function projectRow(projectId: string) {
  const row = getDb()
    .prepare("select workspace_id, visibility from projects where id = ?")
    .get(projectId) as { workspace_id: string; visibility: ProjectVisibility } | undefined;
  if (!row) throw notFound();
  return row;
}

/** Whether a user with this workspace role can see the project. */
export function canSeeProject(userId: string, projectId: string, role?: WorkspaceRole | null): boolean {
  const project = getDb()
    .prepare("select workspace_id, visibility from projects where id = ?")
    .get(projectId) as { workspace_id: string; visibility: ProjectVisibility } | undefined;
  if (!project) return false;
  const r = role === undefined ? workspaceRole(userId, project.workspace_id) : role;
  if (!r) return false;
  if (project.visibility === "workspace" || canAdminister(r)) return true;
  return isProjectMember(userId, projectId);
}

function check(userId: string, workspaceId: string, projectId: string, need: Need) {
  const role = requireMember(userId, workspaceId);
  if (!canSeeProject(userId, projectId, role)) throw notFound();
  if (need === "write" && !canWrite(role)) throw forbidden("Viewers can't make changes.");
  if (need === "admin" && !canAdminister(role)) {
    throw forbidden("Only workspace owners and admins can do that.");
  }
  return role;
}

/** Checks access to a project; private projects 404 for non-members. */
export function requireProjectAccess(userId: string, projectId: string, need: Need = "read") {
  const { workspace_id: workspaceId } = projectRow(projectId);
  const role = check(userId, workspaceId, projectId, need);
  return { role, workspaceId };
}

/** Checks access to an issue through its project. */
export function requireIssueAccess(userId: string, issueId: string, need: Need = "read") {
  const { workspaceId, projectId } = issueWorkspace(issueId);
  const role = check(userId, workspaceId, projectId, need);
  return { role, workspaceId, projectId };
}

/**
 * Ids of the projects in a workspace that the user can see. Use it to filter
 * workspace-wide lists (all issues, search, activity, inbox).
 */
export function visibleProjectIds(userId: string, workspaceId: string): Set<string> {
  const role = workspaceRole(userId, workspaceId);
  if (!role) return new Set();
  const rows = (
    canAdminister(role)
      ? getDb().prepare("select id from projects where workspace_id = ?").all(workspaceId)
      : getDb()
          .prepare(
            `select p.id from projects p
             where p.workspace_id = ? and (p.visibility = 'workspace'
               or exists (select 1 from project_members m where m.project_id = p.id and m.user_id = ?))`,
          )
          .all(workspaceId, userId)
  ) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}
