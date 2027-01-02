import { getDb } from "@/server/db";

/**
 * The server's own public address, from APP_URL (e.g. https://pm.example.com).
 * Used for links in Slack messages and alerts; without it, those carry no link.
 */
export function appUrl(): string | null {
  const raw = process.env.APP_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** A link that opens the issue in its project's list view. */
export function issueUrl(issueId: string, base = appUrl()): string | null {
  if (!base) return null;
  const row = getDb()
    .prepare(
      `select w.slug, p.key from issues i join projects p on p.id = i.project_id
       join workspaces w on w.id = p.workspace_id where i.id = ?`,
    )
    .get(issueId) as { slug: string; key: string } | undefined;
  if (!row) return null;
  return `${base}/${row.slug}/projects/${row.key}/list?issue=${issueId}`;
}
