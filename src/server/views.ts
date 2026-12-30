import { exec, json, many, newId, now, one } from "@/server/db";
import { badRequest, forbidden, notFound } from "@/server/errors";
import { canAdminister, requireMember } from "@/server/permissions";

/**
 * Saved views: a named set of list filters. Private by default; a shared view
 * shows for everyone in the workspace.
 */
/** Same shape as the list page's filters, plus the project it belongs to. */
export interface ViewFilters {
  projectId: string | null;
  search?: string;
  status?: string;
  priority?: string;
  assignee?: string;
  label?: string;
}

export interface SavedView {
  id: string;
  workspace_id: string;
  user_id: string;
  name: string;
  filters: ViewFilters;
  shared: boolean;
  created_at: string;
}

type Row = Omit<SavedView, "filters"> & { filters: string };

const toView = (r: Row): SavedView => ({
  ...r,
  filters: (() => {
    try {
      return JSON.parse(r.filters);
    } catch {
      return {};
    }
  })(),
});

function cleanFilters(input: unknown): ViewFilters {
  const f = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const text = (v: unknown, max = 100) => (typeof v === "string" ? v.slice(0, max) : undefined);
  return {
    projectId: text(f.projectId) ?? null,
    search: text(f.search, 200),
    status: text(f.status),
    priority: text(f.priority),
    assignee: text(f.assignee),
    label: text(f.label),
  };
}

export async function listViews(userId: string, workspaceId: string) {
  await requireMember(userId, workspaceId);
  return (
    await many<Row>(
      "select * from projectflow.saved_views where workspace_id = $1 and (user_id = $2 or shared) order by lower(name), name",
      [workspaceId, userId],
    )
  ).map(toView);
}

export async function createView(
  userId: string,
  workspaceId: string,
  input: { name?: unknown; filters?: unknown; shared?: unknown },
) {
  await requireMember(userId, workspaceId);
  const name = String(input.name ?? "").trim();
  if (name.length < 1 || name.length > 60) throw badRequest("View names are 1 to 60 characters.");
  const row = await one<Row>(
    `insert into projectflow.saved_views (id, workspace_id, user_id, name, filters, shared, created_at)
     values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [newId(), workspaceId, userId, name, json(cleanFilters(input.filters)), Boolean(input.shared), now()],
  );
  return toView(row!);
}

export async function deleteView(userId: string, viewId: string) {
  const row = await one<Row>("select * from projectflow.saved_views where id = $1", [viewId]);
  if (!row) throw notFound();
  const role = await requireMember(userId, row.workspace_id);
  if (row.user_id !== userId && !(row.shared && canAdminister(role))) throw forbidden();
  await exec("delete from projectflow.saved_views where id = $1", [viewId]);
}
