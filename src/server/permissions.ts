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
