/**
 * A small Model Context Protocol server (JSON-RPC over HTTP POST at /api/mcp)
 * so AI assistants can read and update issues with a personal API key. It
 * calls the same permission-checked services as the web app.
 */
import { getDb } from "@/server/db";
import { HttpError } from "@/server/errors";
import * as issues from "@/server/issues";
import type { UserRow } from "@/server/mappers";
import { projectWorkspace, requireProjectAccess, visibleProjectIds } from "@/server/permissions";
import { statusesForWorkspace } from "@/server/statuses";

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type Json = Record<string, unknown>;

interface Tool {
  name: string;
  description: string;
  inputSchema: Json;
  run: (user: UserRow, args: Json) => unknown;
}

const str = (description: string) => ({ type: "string", description });

function workspaceIdFrom(user: UserRow, value: unknown): string {
  const text = String(value ?? "");
  const row = getDb()
    .prepare(
      `select w.id from workspaces w join workspace_members m on m.workspace_id = w.id
       where m.user_id = ? and (w.id = ? or w.slug = ?)`,
    )
    .get(user.id, text, text) as { id: string } | undefined;
  if (!row) throw new HttpError(404, "Workspace not found. Use list_workspaces to see the ones you can use.");
  return row.id;
}

function projectIdFrom(user: UserRow, workspace: unknown, project: unknown): string {
  const text = String(project ?? "");
  const byId = getDb().prepare("select id from projects where id = ?").get(text) as { id: string } | undefined;
  if (byId) {
    requireProjectAccess(user.id, byId.id);
    return byId.id;
  }
  const workspaceId = workspaceIdFrom(user, workspace);
  const byKey = getDb()
    .prepare("select id from projects where workspace_id = ? and key = ?")
    .get(workspaceId, text.toUpperCase()) as { id: string } | undefined;
  if (!byKey) throw new HttpError(404, "Project not found. Use list_projects.");
  requireProjectAccess(user.id, byKey.id);
  return byKey.id;
}

/** Accept an issue id or a key like MA-12 (with workspace). */
function issueIdFrom(user: UserRow, workspace: unknown, issue: unknown): string {
  const text = String(issue ?? "");
  const key = text.match(/^([A-Za-z][A-Za-z0-9]{1,9})-(\d+)$/);
  if (!key) return text;
  const workspaceId = workspaceIdFrom(user, workspace);
  const row = getDb()
    .prepare(
      `select i.id from issues i join projects p on p.id = i.project_id
       where p.workspace_id = ? and p.key = ? and i.number = ?`,
    )
    .get(workspaceId, key[1].toUpperCase(), Number(key[2])) as { id: string } | undefined;
  if (!row) throw new HttpError(404, `No issue ${text.toUpperCase()}.`);
  return row.id;
}

function brief(issue: {
  id: string;
  number: number;
  title: string;
  status: string;
  priority: string;
  labels: string[];
  due_date: string | null;
  assignee?: { full_name: string } | null;
  project_id: string;
}) {
  const key = (getDb().prepare("select key from projects where id = ?").get(issue.project_id) as { key: string })
    .key;
  return {
    id: issue.id,
    key: `${key}-${issue.number}`,
    title: issue.title,
    status: issue.status,
    priority: issue.priority,
    assignee: issue.assignee?.full_name ?? null,
    labels: issue.labels,
    due_date: issue.due_date,
  };
}

const TOOLS: Tool[] = [
  {
    name: "list_workspaces",
    description: "List the workspaces you belong to, with your role in each.",
    inputSchema: { type: "object", properties: {} },
    run: (user) =>
      getDb()
        .prepare(
          `select w.id, w.name, w.slug, m.role from workspaces w join workspace_members m on m.workspace_id = w.id
           where m.user_id = ? order by w.name`,
        )
        .all(user.id),
  },
  {
    name: "list_projects",
    description: "List active projects in a workspace, each with its workflow statuses.",
    inputSchema: {
      type: "object",
      properties: { workspace: str("Workspace id or slug") },
      required: ["workspace"],
    },
    run: (user, args) => {
      const workspaceId = workspaceIdFrom(user, args.workspace);
      const statuses = statusesForWorkspace(workspaceId);
      const visible = visibleProjectIds(user.id, workspaceId);
      return (
        getDb()
          .prepare("select id, key, name, description from projects where workspace_id = ? and status = 'active' order by name")
          .all(workspaceId) as { id: string }[]
      ).filter((p) => visible.has(p.id)).map((p) => ({
        ...p,
        statuses: (statuses[p.id] ?? []).map((s) => ({ key: s.key, name: s.name, category: s.category })),
      }));
    },
  },
  {
    name: "list_issues",
    description: "List issues in a project, optionally filtered by status or assignee email.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: str("Workspace id or slug (needed when project is a key)"),
        project: str("Project id or key, e.g. MA"),
        status: str("Status key from the project's workflow (see list_projects)"),
        assignee_email: str("Only issues assigned to this email"),
        limit: { type: "number", description: "Max issues (default 50)" },
      },
      required: ["project"],
    },
    run: (user, args) => {
      const projectId = projectIdFrom(user, args.workspace, args.project);
      let list = issues.listProjectIssues(user.id, projectId);
      if (args.status) list = list.filter((i) => i.status === args.status);
      if (args.assignee_email) {
        const email = String(args.assignee_email).toLowerCase();
        list = list.filter((i) => i.assignee?.email.toLowerCase() === email);
      }
      return list.slice(0, Math.min(Number(args.limit ?? 50), 200)).map(brief);
    },
  },
  {
    name: "my_issues",
    description: "Open issues assigned to you in a workspace.",
    inputSchema: {
      type: "object",
      properties: { workspace: str("Workspace id or slug") },
      required: ["workspace"],
    },
    run: (user, args) =>
      issues
        .listWorkspaceIssues(user.id, workspaceIdFrom(user, args.workspace))
        .filter((i) => i.assignee_id === user.id && !i.completed_at)
        .map(brief),
  },
  {
    name: "search_issues",
    description: "Full-text search over issue titles and descriptions, or look up a key like MA-12.",
    inputSchema: {
      type: "object",
      properties: { workspace: str("Workspace id or slug"), query: str("Search words") },
      required: ["workspace", "query"],
    },
    run: (user, args) =>
      issues.searchIssues(user.id, workspaceIdFrom(user, args.workspace), String(args.query ?? "")).map((r) => ({
        id: r.id,
        key: `${r.project.key}-${r.number}`,
        title: r.title,
        status: r.status,
      })),
  },
  {
    name: "get_issue",
    description: "Get one issue with its description and comments.",
    inputSchema: {
      type: "object",
      properties: {
        issue: str("Issue id or key like MA-12"),
        workspace: str("Workspace id or slug (needed for keys)"),
      },
      required: ["issue"],
    },
    run: (user, args) => {
      const id = issueIdFrom(user, args.workspace, args.issue);
      const issue = issues.getIssueDetail(user.id, id);
      return {
        ...brief(issue),
        description: issue.description,
        reporter: issue.reporter?.full_name ?? null,
        created_at: issue.created_at,
        comments: issues.listComments(user.id, id).map((c) => ({
          author: c.author?.full_name ?? null,
          body: c.body,
          created_at: c.created_at,
        })),
      };
    },
  },
  {
    name: "create_issue",
    description: "Create an issue in a project.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: str("Workspace id or slug (needed when project is a key)"),
        project: str("Project id or key"),
        title: str("Title"),
        description: str("Markdown description"),
        status: str("Status key from the project's workflow (see list_projects)"),
        priority: { type: "string", enum: ["urgent", "high", "medium", "low", "none"] },
        labels: { type: "array", items: { type: "string" } },
        assignee_email: str("Assign to the member with this email"),
      },
      required: ["project", "title"],
    },
    run: (user, args) => {
      const projectId = projectIdFrom(user, args.workspace, args.project);
      const assigneeId = args.assignee_email ? memberId(projectWorkspace(projectId), args.assignee_email) : null;
      return brief(
        issues.createIssue(user.id, projectId, {
          title: args.title,
          description: args.description ?? "",
          status: args.status,
          priority: args.priority,
          labels: args.labels ?? [],
          assignee_id: assigneeId,
        }),
      );
    },
  },
  {
    name: "update_issue",
    description: "Change an issue's title, description, status, priority, labels, due date or assignee.",
    inputSchema: {
      type: "object",
      properties: {
        issue: str("Issue id or key like MA-12"),
        workspace: str("Workspace id or slug (needed for keys)"),
        title: str("New title"),
        description: str("New description"),
        status: str("Status key from the project's workflow (see list_projects)"),
        priority: { type: "string", enum: ["urgent", "high", "medium", "low", "none"] },
        labels: { type: "array", items: { type: "string" } },
        due_date: str("YYYY-MM-DD, or empty to clear"),
        assignee_email: str("Assign to this member; empty string to unassign"),
      },
      required: ["issue"],
    },
    run: (user, args) => {
      const id = issueIdFrom(user, args.workspace, args.issue);
      const patch: Json = {};
      for (const k of ["title", "description", "status", "priority", "labels", "due_date"]) {
        if (args[k] !== undefined) patch[k] = args[k];
      }
      if (args.assignee_email !== undefined) {
        patch.assignee_id = args.assignee_email
          ? memberId(issueWorkspaceId(id), args.assignee_email)
          : null;
      }
      return brief(issues.updateIssue(user.id, id, patch));
    },
  },
  {
    name: "add_comment",
    description: "Comment on an issue. Use @name to mention a teammate.",
    inputSchema: {
      type: "object",
      properties: {
        issue: str("Issue id or key like MA-12"),
        workspace: str("Workspace id or slug (needed for keys)"),
        body: str("Comment text (markdown)"),
      },
      required: ["issue", "body"],
    },
    run: (user, args) => {
      issues.addComment(user.id, issueIdFrom(user, args.workspace, args.issue), args.body);
      return { ok: true };
    },
  },
];

function issueWorkspaceId(issueId: string) {
  const row = getDb()
    .prepare("select p.workspace_id from issues i join projects p on p.id = i.project_id where i.id = ?")
    .get(issueId) as { workspace_id: string } | undefined;
  if (!row) throw new HttpError(404, "Issue not found.");
  return row.workspace_id;
}

function memberId(workspaceId: string, email: unknown) {
  const row = getDb()
    .prepare(
      `select u.id from users u join workspace_members m on m.user_id = u.id
       where m.workspace_id = ? and u.email = ?`,
    )
    .get(workspaceId, String(email).trim().toLowerCase()) as { id: string } | undefined;
  if (!row) throw new HttpError(400, `${email} isn't a member of this workspace.`);
  return row.id;
}

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Json;
}

function result(id: RpcRequest["id"], value: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result: value };
}

function rpcError(id: RpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/** Handle one JSON-RPC message; returns null for notifications. */
export function handleRpc(user: UserRow, message: RpcRequest) {
  const isNotification = message.id === undefined;
  const method = message.method ?? "";
  try {
    switch (method) {
      case "initialize": {
        const requested = String(message.params?.protocolVersion ?? "");
        return result(message.id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "projectflow", version: "0.2.0" },
          instructions:
            "ProjectFlow issue tracker. Start with list_workspaces, then list_projects. Issue keys look like MA-12.",
        });
      }
      case "ping":
        return result(message.id, {});
      case "tools/list":
        return result(message.id, {
          tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
        });
      case "tools/call": {
        const name = String(message.params?.name ?? "");
        const tool = TOOLS.find((t) => t.name === name);
        if (!tool) return rpcError(message.id, -32602, `Unknown tool: ${name}`);
        try {
          const output = tool.run(user, (message.params?.arguments as Json) ?? {});
          return result(message.id, {
            content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
          });
        } catch (error) {
          // Tool errors go back to the model as text so it can correct itself.
          const text = error instanceof HttpError ? error.message : "Something went wrong on the server.";
          if (!(error instanceof HttpError)) console.error("[mcp]", error);
          return result(message.id, { content: [{ type: "text", text }], isError: true });
        }
      }
      default:
        if (method.startsWith("notifications/")) return null;
        return isNotification ? null : rpcError(message.id, -32601, `Method not found: ${method}`);
    }
  } catch (error) {
    console.error("[mcp]", error);
    return rpcError(message.id, -32603, "Internal error");
  }
}

export const MCP_TOOL_NAMES = TOOLS.map((t) => t.name);
