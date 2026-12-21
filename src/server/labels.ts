import { getDb, newId, now } from "@/server/db";
import { badRequest, conflict, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { requireAdmin, requireMember, requireWriter } from "@/server/permissions";

/**
 * Workspace labels with colours. Issues still store label names (lower case)
 * in their `labels` array, so a label's colour is looked up by name. Renaming
 * a label renames it on every issue; deleting it takes it off every issue.
 */
export interface Label {
  id: string;
  workspace_id: string;
  name: string;
  color: string;
  created_at: string;
}

/** Colours offered for labels, and picked in turn for labels made on the fly. */
export const LABEL_COLORS = [
  "#EF4444",
  "#F97316",
  "#F59E0B",
  "#10B981",
  "#14B8A6",
  "#3B82F6",
  "#6366F1",
  "#8B5CF6",
  "#EC4899",
  "#9A9A96",
];

const HEX = /^#[0-9a-fA-F]{6}$/;

function cleanName(value: unknown) {
  const name = String(value ?? "").trim().toLowerCase();
  if (!name || name.length > 40) throw badRequest("A label needs a name of up to 40 characters.");
  return name;
}

function cleanColor(value: unknown, fallback: string) {
  if (value === undefined || value === null || value === "") return fallback;
  const color = String(value);
  if (!HEX.test(color)) throw badRequest("Colour must look like #3B82F6.");
  return color.toUpperCase();
}

function colorFor(name: string) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return LABEL_COLORS[hash % (LABEL_COLORS.length - 1)];
}

export function labelsOf(workspaceId: string): Label[] {
  return getDb()
    .prepare("select * from labels where workspace_id = ? order by name")
    .all(workspaceId) as Label[];
}

/** Called when an issue is saved: any label name it uses becomes a workspace label. */
export function ensureLabels(workspaceId: string, names: string[]) {
  if (names.length === 0) return;
  const stmt = getDb().prepare(
    "insert into labels (id, workspace_id, name, color, created_at) values (?, ?, ?, ?, ?) on conflict do nothing",
  );
  const ts = now();
  let added = false;
  for (const name of names) added = stmt.run(newId(), workspaceId, name, colorFor(name), ts).changes > 0 || added;
  if (added) publish({ workspaceId, topics: [`workspace:${workspaceId}`] });
}

export function listLabels(userId: string, workspaceId: string) {
  requireMember(userId, workspaceId);
  return labelsOf(workspaceId);
}

export function createLabel(userId: string, workspaceId: string, input: { name?: unknown; color?: unknown }) {
  requireWriter(userId, workspaceId);
  const name = cleanName(input.name);
  const color = cleanColor(input.color, colorFor(name));
  const id = newId();
  const result = getDb()
    .prepare(
      "insert into labels (id, workspace_id, name, color, created_at) values (?, ?, ?, ?, ?) on conflict do nothing",
    )
    .run(id, workspaceId, name, color, now());
  if (result.changes === 0) throw conflict(`There's already a label called "${name}".`);
  publish({ workspaceId, topics: [`workspace:${workspaceId}`] });
  return getDb().prepare("select * from labels where id = ?").get(id) as Label;
}

function getLabel(id: string) {
  const row = getDb().prepare("select * from labels where id = ?").get(id) as Label | undefined;
  if (!row) throw notFound();
  return row;
}

/** Rewrite one label name on every issue in the workspace (or drop it when `to` is null). */
function relabelIssues(workspaceId: string, from: string, to: string | null) {
  const db = getDb();
  const rows = db
    .prepare(
      `select i.id, i.labels from issues i join projects p on p.id = i.project_id, json_each(i.labels) j
       where p.workspace_id = ? and j.value = ? group by i.id`,
    )
    .all(workspaceId, from) as { id: string; labels: string }[];
  const update = db.prepare("update issues set labels = ? where id = ?");
  for (const row of rows) {
    const current = JSON.parse(row.labels) as string[];
    const next = [...new Set(current.map((l) => (l === from ? to : l)).filter((l): l is string => l !== null))];
    update.run(JSON.stringify(next), row.id);
  }
  return rows.length;
}

export function updateLabel(userId: string, labelId: string, input: { name?: unknown; color?: unknown }) {
  const label = getLabel(labelId);
  requireAdmin(userId, label.workspace_id);
  const db = getDb();
  const name = input.name === undefined ? label.name : cleanName(input.name);
  const color = cleanColor(input.color, label.color);
  db.transaction(() => {
    if (name !== label.name) {
      const taken = db
        .prepare("select 1 from labels where workspace_id = ? and name = ? and id <> ?")
        .get(label.workspace_id, name, labelId);
      if (taken) throw conflict(`There's already a label called "${name}".`);
      relabelIssues(label.workspace_id, label.name, name);
    }
    db.prepare("update labels set name = ?, color = ? where id = ?").run(name, color, labelId);
  })();
  publish({ workspaceId: label.workspace_id, topics: [`workspace:${label.workspace_id}`] });
  return getLabel(labelId);
}

export function deleteLabel(userId: string, labelId: string) {
  const label = getLabel(labelId);
  requireAdmin(userId, label.workspace_id);
  const db = getDb();
  const removed = db.transaction(() => {
    const count = relabelIssues(label.workspace_id, label.name, null);
    db.prepare("delete from labels where id = ?").run(labelId);
    db.prepare(
      "update automation_rules set enabled = 0 where action = 'add_label' and action_value = ? and project_id in (select id from projects where workspace_id = ?)",
    ).run(label.name, label.workspace_id);
    return count;
  })();
  publish({ workspaceId: label.workspace_id, topics: [`workspace:${label.workspace_id}`] });
  return { removedFromIssues: removed };
}
