import { getDb, newId, now } from "@/server/db";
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

type Row = Omit<SavedView, "filters" | "shared"> & { filters: string; shared: number };

const toView = (r: Row): SavedView => ({
  ...r,
  filters: (() => {
    try {
      return JSON.parse(r.filters);
    } catch {
      return {};
    }
  })(),
  shared: Boolean(r.shared),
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

export function listViews(userId: string, workspaceId: string) {
  requireMember(userId, workspaceId);
  return (
    getDb()
      .prepare(
        "select * from saved_views where workspace_id = ? and (user_id = ? or shared = 1) order by name collate nocase",
      )
      .all(workspaceId, userId) as Row[]
  ).map(toView);
}

export function createView(
  userId: string,
  workspaceId: string,
  input: { name?: unknown; filters?: unknown; shared?: unknown },
) {
  requireMember(userId, workspaceId);
  const name = String(input.name ?? "").trim();
  if (name.length < 1 || name.length > 60) throw badRequest("View names are 1 to 60 characters.");
  const id = newId();
  getDb()
    .prepare(
      "insert into saved_views (id, workspace_id, user_id, name, filters, shared, created_at) values (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(id, workspaceId, userId, name, JSON.stringify(cleanFilters(input.filters)), input.shared ? 1 : 0, now());
  return toView(getDb().prepare("select * from saved_views where id = ?").get(id) as Row);
}

export function deleteView(userId: string, viewId: string) {
  const row = getDb().prepare("select * from saved_views where id = ?").get(viewId) as Row | undefined;
  if (!row) throw notFound();
  const role = requireMember(userId, row.workspace_id);
  if (row.user_id !== userId && !(row.shared && canAdminister(role))) throw forbidden();
  getDb().prepare("delete from saved_views where id = ?").run(viewId);
}
