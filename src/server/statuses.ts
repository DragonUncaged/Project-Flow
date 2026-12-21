import { getDb, newId } from "@/server/db";
import { badRequest, conflict, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { projectWorkspace, requireAdmin, requireMember } from "@/server/permissions";

/**
 * Each project has its own workflow, like a Linear team. Every status sits in
 * one of five categories, which decide how it behaves: completed and canceled
 * count as closed (they set `completed_at` and drop out of "open" counts).
 */
export const CATEGORIES = ["backlog", "unstarted", "started", "completed", "canceled"] as const;
export type StatusCategory = (typeof CATEGORIES)[number];

export interface ProjectStatus {
  id: string;
  project_id: string;
  key: string;
  name: string;
  category: StatusCategory;
  color: string;
  position: number;
}

export const DEFAULT_STATUSES: Omit<ProjectStatus, "id" | "project_id">[] = [
  { key: "backlog", name: "Backlog", category: "backlog", color: "#6B7280", position: 1 },
  { key: "todo", name: "Todo", category: "unstarted", color: "#64748B", position: 2 },
  { key: "in_progress", name: "In Progress", category: "started", color: "#3B82F6", position: 3 },
  { key: "in_review", name: "In Review", category: "started", color: "#8B5CF6", position: 4 },
  { key: "done", name: "Done", category: "completed", color: "#10B981", position: 5 },
  { key: "canceled", name: "Canceled", category: "canceled", color: "#9CA3AF", position: 6 },
];

export const isClosedCategory = (category: string) => category === "completed" || category === "canceled";

export function seedDefaultStatuses(projectId: string) {
  const stmt = getDb().prepare(
    "insert into project_statuses (id, project_id, key, name, category, color, position) values (?, ?, ?, ?, ?, ?, ?)",
  );
  for (const s of DEFAULT_STATUSES) stmt.run(newId(), projectId, s.key, s.name, s.category, s.color, s.position);
}

export function statusesOf(projectId: string): ProjectStatus[] {
  return getDb()
    .prepare("select * from project_statuses where project_id = ? order by position asc, rowid asc")
    .all(projectId) as ProjectStatus[];
}

export function statusesForWorkspace(workspaceId: string): Record<string, ProjectStatus[]> {
  const rows = getDb()
    .prepare(
      `select s.* from project_statuses s join projects p on p.id = s.project_id
       where p.workspace_id = ? order by s.position asc, s.rowid asc`,
    )
    .all(workspaceId) as ProjectStatus[];
  const map: Record<string, ProjectStatus[]> = {};
  for (const row of rows) (map[row.project_id] ??= []).push(row);
  return map;
}

/** The status row for `key` in a project, or a 400 naming the valid keys. */
export function requireStatus(projectId: string, key: unknown): ProjectStatus {
  const row = getDb()
    .prepare("select * from project_statuses where project_id = ? and key = ?")
    .get(projectId, String(key ?? "")) as ProjectStatus | undefined;
  if (!row) {
    const keys = statusesOf(projectId).map((s) => s.key).join(", ");
    throw badRequest(`Unknown status. This project uses: ${keys}.`);
  }
  return row;
}

/** Where new issues start: the first unstarted status, else the first one. */
export function defaultStatusKey(projectId: string): string {
  const list = statusesOf(projectId);
  return (list.find((s) => s.category === "unstarted") ?? list[0])?.key ?? "todo";
}

export function listStatuses(userId: string, projectId: string) {
  requireMember(userId, projectWorkspace(projectId));
  return statusesOf(projectId);
}

function cleanName(value: unknown) {
  const name = String(value ?? "").trim();
  if (name.length < 1 || name.length > 40) throw badRequest("Status names are 1 to 40 characters.");
  return name;
}

function cleanColor(value: unknown, fallback: string) {
  const text = String(value ?? fallback);
  if (!/^#[0-9a-fA-F]{6}$/.test(text)) throw badRequest("Colours look like #3B82F6.");
  return text.toUpperCase();
}

function cleanCategory(value: unknown): StatusCategory {
  if (!CATEGORIES.includes(value as StatusCategory)) {
    throw badRequest(`Category must be one of ${CATEGORIES.join(", ")}.`);
  }
  return value as StatusCategory;
}

const keyFrom = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30) || "status";

function touch(projectId: string) {
  const workspaceId = projectWorkspace(projectId);
  publish({ workspaceId, topics: [`workspace:${workspaceId}`, `project:${projectId}`] });
}

export function createStatus(
  userId: string,
  projectId: string,
  input: { name?: unknown; category?: unknown; color?: unknown },
) {
  requireAdmin(userId, projectWorkspace(projectId));
  const name = cleanName(input.name);
  const category = cleanCategory(input.category ?? "started");
  let key = keyFrom(name);
  const existing = new Set(statusesOf(projectId).map((s) => s.key));
  for (let n = 2; existing.has(key); n++) key = `${keyFrom(name).slice(0, 27)}_${n}`;
  // Place it after the last status of the same category, keeping categories grouped.
  const list = statusesOf(projectId);
  const order = CATEGORIES.indexOf(category);
  const before = list.filter((s) => CATEGORIES.indexOf(s.category) <= order);
  const after = list.filter((s) => CATEGORIES.indexOf(s.category) > order);
  const lo = before.length ? before[before.length - 1].position : 0;
  const hi = after.length ? after[0].position : lo + 2;
  const id = newId();
  getDb()
    .prepare(
      "insert into project_statuses (id, project_id, key, name, category, color, position) values (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(id, projectId, key, name, category, cleanColor(input.color, "#3B82F6"), (lo + hi) / 2);
  touch(projectId);
  return getDb().prepare("select * from project_statuses where id = ?").get(id) as ProjectStatus;
}

function getStatusRow(statusId: string) {
  const row = getDb().prepare("select * from project_statuses where id = ?").get(statusId) as
    | ProjectStatus
    | undefined;
  if (!row) throw notFound();
  return row;
}

/** Rename, recolour, re-categorise or move a status. Its key never changes. */
export function updateStatus(
  userId: string,
  statusId: string,
  input: { name?: unknown; category?: unknown; color?: unknown; position?: unknown },
) {
  const row = getStatusRow(statusId);
  requireAdmin(userId, projectWorkspace(row.project_id));
  const next = {
    name: input.name === undefined ? row.name : cleanName(input.name),
    category: input.category === undefined ? row.category : cleanCategory(input.category),
    color: input.color === undefined ? row.color : cleanColor(input.color, row.color),
    position: input.position === undefined ? row.position : Number(input.position),
  };
  if (!Number.isFinite(next.position)) throw badRequest("Invalid position.");
  getDb()
    .prepare("update project_statuses set name = ?, category = ?, color = ?, position = ? where id = ?")
    .run(next.name, next.category, next.color, next.position, statusId);
  touch(row.project_id);
  return getStatusRow(statusId);
}

/** Delete a status, moving its issues to another status of the same project. */
export function deleteStatus(userId: string, statusId: string, moveTo: unknown) {
  const row = getStatusRow(statusId);
  requireAdmin(userId, projectWorkspace(row.project_id));
  const list = statusesOf(row.project_id);
  if (list.length <= 1) throw conflict("A project needs at least one status.");
  const target = requireStatus(row.project_id, moveTo);
  if (target.id === row.id) throw badRequest("Pick a different status to move its issues to.");
  const db = getDb();
  db.transaction(() => {
    const now = new Date().toISOString();
    db.prepare(
      `update issues set status = ?, updated_at = ?,
         completed_at = case when ? then coalesce(completed_at, ?) else null end
       where project_id = ? and status = ?`,
    ).run(target.key, now, isClosedCategory(target.category) ? 1 : 0, now, row.project_id, row.key);
    db.prepare("update automation_rules set enabled = 0 where project_id = ? and (trigger_value = ? or action_value = ?)").run(
      row.project_id,
      row.key,
      row.key,
    );
    db.prepare("delete from project_statuses where id = ?").run(statusId);
  })();
  touch(row.project_id);
}
