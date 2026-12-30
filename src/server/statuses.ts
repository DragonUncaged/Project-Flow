import { exec, many, newId, now, one, transaction } from "@/server/db";
import { badRequest, conflict, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { projectWorkspace, requireProjectAccess } from "@/server/permissions";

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

export async function seedDefaultStatuses(projectId: string) {
  const all = DEFAULT_STATUSES;
  await exec(
    `insert into projectflow.project_statuses (id, project_id, key, name, category, color, position)
     select s.id, $1, s.key, s.name, s.category, s.color, s.position
     from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::float8[])
       as s (id, key, name, category, color, position)`,
    [
      projectId,
      all.map(() => newId()),
      all.map((s) => s.key),
      all.map((s) => s.name),
      all.map((s) => s.category),
      all.map((s) => s.color),
      all.map((s) => s.position),
    ],
  );
}

export async function statusesOf(projectId: string): Promise<ProjectStatus[]> {
  return await many<ProjectStatus>(
    "select * from projectflow.project_statuses where project_id = $1 order by position asc, id asc",
    [projectId],
  );
}

export async function statusesForWorkspace(workspaceId: string): Promise<Record<string, ProjectStatus[]>> {
  const rows = await many<ProjectStatus>(
    `select s.* from projectflow.project_statuses s join projectflow.projects p on p.id = s.project_id
       where p.workspace_id = $1 order by s.position asc, s.id asc`,
    [workspaceId],
  );
  const map: Record<string, ProjectStatus[]> = {};
  for (const row of rows) (map[row.project_id] ??= []).push(row);
  return map;
}

/** The status row for `key` in a project, or a 400 naming the valid keys. */
export async function requireStatus(projectId: string, key: unknown): Promise<ProjectStatus> {
  const row = await one<ProjectStatus>(
    "select * from projectflow.project_statuses where project_id = $1 and key = $2",
    [projectId, String(key ?? "")],
  );
  if (!row) {
    const keys = (await statusesOf(projectId)).map((s) => s.key).join(", ");
    throw badRequest(`Unknown status. This project uses: ${keys}.`);
  }
  return row;
}

/**
 * Hold a project's workflow still until the transaction ends. Changing it
 * (or numbering a new issue) excludes everyone; "read" only excludes changes.
 */
export async function lockProject(projectId: string, mode: "change" | "read" = "change") {
  await one(
    `select 1 from projectflow.projects where id = $1 for ${mode === "change" ? "no key update" : "share"}`,
    [projectId],
  );
}

/** Where new issues start: the first unstarted status, else the first one. */
export async function defaultStatusKey(projectId: string): Promise<string> {
  const list = await statusesOf(projectId);
  return (list.find((s) => s.category === "unstarted") ?? list[0])?.key ?? "todo";
}

export async function listStatuses(userId: string, projectId: string) {
  await requireProjectAccess(userId, projectId);
  return await statusesOf(projectId);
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

async function touch(projectId: string) {
  const workspaceId = await projectWorkspace(projectId);
  publish({ workspaceId, topics: [`workspace:${workspaceId}`, `project:${projectId}`] });
}

export async function createStatus(
  userId: string,
  projectId: string,
  input: { name?: unknown; category?: unknown; color?: unknown },
) {
  await requireProjectAccess(userId, projectId, "admin");
  const name = cleanName(input.name);
  const category = cleanCategory(input.category ?? "started");
  let key = keyFrom(name);
  const list = await statusesOf(projectId);
  const existing = new Set(list.map((s) => s.key));
  for (let n = 2; existing.has(key); n++) key = `${keyFrom(name).slice(0, 27)}_${n}`;
  // Place it after the last status of the same category, keeping categories grouped.
  const order = CATEGORIES.indexOf(category);
  const before = list.filter((s) => CATEGORIES.indexOf(s.category) <= order);
  const after = list.filter((s) => CATEGORIES.indexOf(s.category) > order);
  const lo = before.length ? before[before.length - 1].position : 0;
  const hi = after.length ? after[0].position : lo + 2;
  const id = newId();
  await exec(
    "insert into projectflow.project_statuses (id, project_id, key, name, category, color, position) values ($1, $2, $3, $4, $5, $6, $7)",
    [id, projectId, key, name, category, cleanColor(input.color, "#3B82F6"), (lo + hi) / 2],
  );
  await touch(projectId);
  return getStatusRow(id);
}

async function getStatusRow(statusId: string) {
  const row = await one<ProjectStatus>("select * from projectflow.project_statuses where id = $1", [
    statusId,
  ]);
  if (!row) throw notFound();
  return row;
}

/** Rename, recolour, re-categorise or move a status. Its key never changes. */
export async function updateStatus(
  userId: string,
  statusId: string,
  input: { name?: unknown; category?: unknown; color?: unknown; position?: unknown },
) {
  const row = await getStatusRow(statusId);
  await requireProjectAccess(userId, row.project_id, "admin");
  const next = {
    name: input.name === undefined ? row.name : cleanName(input.name),
    category: input.category === undefined ? row.category : cleanCategory(input.category),
    color: input.color === undefined ? row.color : cleanColor(input.color, row.color),
    position: input.position === undefined ? row.position : Number(input.position),
  };
  if (!Number.isFinite(next.position)) throw badRequest("Invalid position.");
  await exec(
    "update projectflow.project_statuses set name = $1, category = $2, color = $3, position = $4 where id = $5",
    [next.name, next.category, next.color, next.position, statusId],
  );
  await touch(row.project_id);
  return await getStatusRow(statusId);
}

/** Delete a status, moving its issues to another status of the same project. */
export async function deleteStatus(userId: string, statusId: string, moveTo: unknown) {
  const row = await getStatusRow(statusId);
  await requireProjectAccess(userId, row.project_id, "admin");
  await transaction(async () => {
    // Issues can't be created in, or moved to, this status while it goes away.
    await lockProject(row.project_id);
    const list = await statusesOf(row.project_id);
    if (list.length <= 1) throw conflict("A project needs at least one status.");
    const target = await requireStatus(row.project_id, moveTo);
    if (target.id === row.id) throw badRequest("Pick a different status to move its issues to.");
    await exec(
      `update projectflow.issues set status = $1, updated_at = $2,
         completed_at = case when $3 then coalesce(completed_at, $2) else null end
       where project_id = $4 and status = $5`,
      [target.key, now(), isClosedCategory(target.category), row.project_id, row.key],
    );
    await exec(
      "update projectflow.automation_rules set enabled = false where project_id = $1 and (trigger_value = $2 or action_value = $2)",
      [row.project_id, row.key],
    );
    await exec("delete from projectflow.project_statuses where id = $1", [statusId]);
  });
  await touch(row.project_id);
}
