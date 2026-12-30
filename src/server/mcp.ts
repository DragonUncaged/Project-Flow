/**
 * A small Model Context Protocol server (JSON-RPC over HTTP POST at /api/mcp)
 * so AI assistants can read and update issues with a personal API key. It
 * calls the same permission-checked services as the web app.
 */
import { many, one } from "@/server/db";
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
  run: (user: UserRow, args: Json) => Promise<unknown>;
}

const str = (description: string) => ({ type: "string", description });

async function workspaceIdFrom(user: UserRow, value: unknown): Promise<string> {
  const text = String(value ?? "");
  const row = await one<{ id: string }>(
    `select w.id from projectflow.workspaces w join projectflow.workspace_members m on m.workspace_id = w.id
       where m.user_id = $1 and (w.id = $2 or w.slug = $3)`,
    [user.id, text, text],
  );
  if (!row) throw new HttpError(404, "Workspace not found. Use list_workspaces to see the ones you can use.");
  return row.id;
}

async function projectIdFrom(user: UserRow, workspace: unknown, project: unknown): Promise<string> {
  const text = String(project ?? "");
  const byId = await one<{ id: string }>("select id from projectflow.projects where id = $1", [text]);
  if (byId) {
    await requireProjectAccess(user.id, byId.id);
    return byId.id;
  }
  const workspaceId = await workspaceIdFrom(user, workspace);
  const byKey = await one<{ id: string }>(
    "select id from projectflow.projects where workspace_id = $1 and key = $2",
    [workspaceId, text.toUpperCase()],
  );
  if (!byKey) throw new HttpError(404, "Project not found. Use list_projects.");
  await requireProjectAccess(user.id, byKey.id);
  return byKey.id;
}

/** Accept an issue id or a key like MA-12 (with workspace). */
async function issueIdFrom(user: UserRow, workspace: unknown, issue: unknown): Promise<string> {
  const text = String(issue ?? "");
  const key = text.match(/^([A-Za-z][A-Za-z0-9]{1,9})-(\d+)$/);
  if (!key) return text;
  const workspaceId = await workspaceIdFrom(user, workspace);
  const row = await one<{ id: string }>(
    `select i.id from projectflow.issues i join projectflow.projects p on p.id = i.project_id
       where p.workspace_id = $1 and p.key = $2 and i.number = $3`,
    [workspaceId, key[1].toUpperCase(), Number(key[2])],
  );
  if (!row) throw new HttpError(404, `No issue ${text.toUpperCase()}.`);
  return row.id;
}

/** Project keys by id, for building issue keys like MA-12. */
async function projectKeys(ids: string[]) {
  const rows = await many<{ id: string; key: string }>(
    "select id, key from projectflow.projects where id = any($1::text[])",
    [[...new Set(ids)]],
  );
  return new Map(rows.map((r) => [r.id, r.key]));
}

interface BriefIssue {
  id: string;
  number: number;
  title: string;
  status: string;
  priority: string;
  labels: string[];
  due_date: string | null;
  assignee?: { full_name: string } | null;
  project_id: string;
}

async function briefs(list: BriefIssue[]) {
  const keys = await projectKeys(list.map((i) => i.project_id));
  return list.map((issue) => ({
    id: issue.id,
    key: `${keys.get(issue.project_id)}-${issue.number}`,
    title: issue.title,
    status: issue.status,
    priority: issue.priority,
    assignee: issue.assignee?.full_name ?? null,
    labels: issue.labels,
    due_date: issue.due_date,
  }));
}

const brief = async (issue: BriefIssue) => (await briefs([issue]))[0];

const TOOLS: Tool[] = [
  {
    name: "list_workspaces",
    description: "List the workspaces you belong to, with your role in each.",
    inputSchema: { type: "object", properties: {} },
    run: (user) =>
      many(
        `select w.id, w.name, w.slug, m.role from projectflow.workspaces w join projectflow.workspace_members m on m.workspace_id = w.id
           where m.user_id = $1 order by w.name`,
        [user.id],
      ),
  },
  {
    name: "list_projects",
    description: "List active projects in a workspace, each with its workflow statuses.",
    inputSchema: {
      type: "object",
      properties: { workspace: str("Workspace id or slug") },
      required: ["workspace"],
    },
    run: async (user, args) => {
      const workspaceId = await workspaceIdFrom(user, args.workspace);
      const statuses = await statusesForWorkspace(workspaceId);
      const visible = await visibleProjectIds(user.id, workspaceId);
      return (
        await many<{ id: string }>(
          "select id, key, name, description from projectflow.projects where workspace_id = $1 and status = 'active' order by name",
          [workspaceId],
        )
      )
        .filter((p) => visible.has(p.id))
        .map((p) => ({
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
    run: async (user, args) => {
      const projectId = await projectIdFrom(user, args.workspace, args.project);
      let list = await issues.listProjectIssues(user.id, projectId);
      if (args.status) list = list.filter((i) => i.status === args.status);
      if (args.assignee_email) {
        const email = String(args.assignee_email).toLowerCase();
        list = list.filter((i) => i.assignee?.email.toLowerCase() === email);
      }
      return briefs(list.slice(0, Math.min(Number(args.limit ?? 50), 200)));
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
    run: async (user, args) => {
      const list = await issues.listWorkspaceIssues(user.id, await workspaceIdFrom(user, args.workspace));
      return briefs(list.filter((i) => i.assignee_id === user.id && !i.completed_at));
    },
  },
  {
    name: "search_issues",
    description: "Full-text search over issue titles and descriptions, or look up a key like MA-12.",
    inputSchema: {
      type: "object",
      properties: { workspace: str("Workspace id or slug"), query: str("Search words") },
      required: ["workspace", "query"],
    },
    run: async (user, args) =>
      (
        await issues.searchIssues(
          user.id,
          await workspaceIdFrom(user, args.workspace),
          String(args.query ?? ""),
        )
      ).map((r) => ({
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
    run: async (user, args) => {
      const id = await issueIdFrom(user, args.workspace, args.issue);
      const issue = await issues.getIssueDetail(user.id, id);
      return {
        ...(await brief(issue)),
        description: issue.description,
        reporter: issue.reporter?.full_name ?? null,
        created_at: issue.created_at,
        comments: (await issues.listComments(user.id, id)).map((c) => ({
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
    run: async (user, args) => {
      const projectId = await projectIdFrom(user, args.workspace, args.project);
      const assigneeId = args.assignee_email
        ? await memberId(await projectWorkspace(projectId), args.assignee_email)
        : null;
      return await brief(
        await issues.createIssue(user.id, projectId, {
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
    run: async (user, args) => {
      const id = await issueIdFrom(user, args.workspace, args.issue);
      const patch: Json = {};
      for (const k of ["title", "description", "status", "priority", "labels", "due_date"]) {
        if (args[k] !== undefined) patch[k] = args[k];
      }
      if (args.assignee_email !== undefined) {
        patch.assignee_id = args.assignee_email
          ? await memberId(await issueWorkspaceId(id), args.assignee_email)
          : null;
      }
      return await brief(await issues.updateIssue(user.id, id, patch));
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
    run: async (user, args) => {
      await issues.addComment(user.id, await issueIdFrom(user, args.workspace, args.issue), args.body);
      return { ok: true };
    },
  },
];

async function issueWorkspaceId(issueId: string) {
  const row = await one<{ workspace_id: string }>(
    "select p.workspace_id from projectflow.issues i join projectflow.projects p on p.id = i.project_id where i.id = $1",
    [issueId],
  );
  if (!row) throw new HttpError(404, "Issue not found.");
  return row.workspace_id;
}

async function memberId(workspaceId: string, email: unknown) {
  const row = await one<{ id: string }>(
    `select u.id from projectflow.users u join projectflow.workspace_members m on m.user_id = u.id
       where m.workspace_id = $1 and u.email = $2`,
    [workspaceId, String(email).trim().toLowerCase()],
  );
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
export async function handleRpc(user: UserRow, message: RpcRequest) {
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
          const output = await tool.run(user, (message.params?.arguments as Json) ?? {});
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
