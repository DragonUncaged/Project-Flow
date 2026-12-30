import { exec, many, newId, now, one, transaction } from "@/server/db";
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
  const name = String(value ?? "")
    .trim()
    .toLowerCase();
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

export async function labelsOf(workspaceId: string): Promise<Label[]> {
  return await many<Label>("select * from projectflow.labels where workspace_id = $1 order by name", [
    workspaceId,
  ]);
}

/** Called when an issue is saved: any label name it uses becomes a workspace label. */
export async function ensureLabels(workspaceId: string, names: string[]) {
  if (names.length === 0) return;
  // Always in the same order, so two issues saved together can't block each other.
  const sorted = [...names].sort();
  const added = await exec(
    `insert into projectflow.labels (id, workspace_id, name, color, created_at)
     select l.id, $1, l.name, l.color, $2
     from unnest($3::text[], $4::text[], $5::text[]) as l (id, name, color)
     on conflict do nothing`,
    [workspaceId, now(), sorted.map(() => newId()), sorted, sorted.map(colorFor)],
  );
  if (added > 0) publish({ workspaceId, topics: [`workspace:${workspaceId}`] });
}

export async function listLabels(userId: string, workspaceId: string) {
  await requireMember(userId, workspaceId);
  return await labelsOf(workspaceId);
}

export async function createLabel(
  userId: string,
  workspaceId: string,
  input: { name?: unknown; color?: unknown },
) {
  await requireWriter(userId, workspaceId);
  const name = cleanName(input.name);
  const color = cleanColor(input.color, colorFor(name));
  const label = await one<Label>(
    `insert into projectflow.labels (id, workspace_id, name, color, created_at)
     values ($1, $2, $3, $4, $5) on conflict do nothing returning *`,
    [newId(), workspaceId, name, color, now()],
  );
  if (!label) throw conflict(`There's already a label called "${name}".`);
  publish({ workspaceId, topics: [`workspace:${workspaceId}`] });
  return label;
}

async function getLabel(id: string) {
  const row = await one<Label>("select * from projectflow.labels where id = $1", [id]);
  if (!row) throw notFound();
  return row;
}

/** Rewrite one label name on every issue in the workspace (or drop it when `to` is null). */
function relabelIssues(workspaceId: string, from: string, to: string | null) {
  return exec(
    `update projectflow.issues i
     set labels = (
       select coalesce(jsonb_agg(l.name order by l.position), '[]')
       from (
         select e.name, min(e.position) as position
         from (
           select case when value = $2::text then $3::text else value end as name, position
           from jsonb_array_elements_text(i.labels) with ordinality as x (value, position)
         ) e
         where e.name is not null
         group by e.name
       ) l
     )
     from projectflow.projects p
     where p.id = i.project_id and p.workspace_id = $1 and i.labels @> jsonb_build_array($2::text)`,
    [workspaceId, from, to],
  );
}

export async function updateLabel(
  userId: string,
  labelId: string,
  input: { name?: unknown; color?: unknown },
) {
  const label = await getLabel(labelId);
  await requireAdmin(userId, label.workspace_id);

  const name = input.name === undefined ? label.name : cleanName(input.name);
  const color = cleanColor(input.color, label.color);
  await transaction(async () => {
    if (name !== label.name) {
      const taken = await one(
        "select 1 from projectflow.labels where workspace_id = $1 and name = $2 and id <> $3",
        [label.workspace_id, name, labelId],
      );
      if (taken) throw conflict(`There's already a label called "${name}".`);
      await relabelIssues(label.workspace_id, label.name, name);
    }
    await exec("update projectflow.labels set name = $1, color = $2 where id = $3", [name, color, labelId]);
  });
  publish({ workspaceId: label.workspace_id, topics: [`workspace:${label.workspace_id}`] });
  return await getLabel(labelId);
}

export async function deleteLabel(userId: string, labelId: string) {
  const label = await getLabel(labelId);
  await requireAdmin(userId, label.workspace_id);

  const removed = await transaction(async () => {
    const count = await relabelIssues(label.workspace_id, label.name, null);
    await exec("delete from projectflow.labels where id = $1", [labelId]);
    await exec(
      "update projectflow.automation_rules set enabled = false where action = 'add_label' and action_value = $1 and project_id in (select id from projectflow.projects where workspace_id = $2)",
      [label.name, label.workspace_id],
    );
    return count;
  });
  publish({ workspaceId: label.workspace_id, topics: [`workspace:${label.workspace_id}`] });
  return { removedFromIssues: removed };
}
