import { NextResponse, type NextRequest } from "next/server";

import * as apiKeys from "@/server/apikeys";
import * as auth from "@/server/auth";
import { HttpError, badRequest, unauthorized } from "@/server/errors";
import * as attachments from "@/server/attachments";
import * as automations from "@/server/automations";
import * as issues from "@/server/issues";
import * as labels from "@/server/labels";
import * as notifications from "@/server/notifications";
import * as slack from "@/server/slack";
import * as statuses from "@/server/statuses";
import * as views from "@/server/views";
import * as webhooks from "@/server/webhooks";
import type { UserRow } from "@/server/mappers";
import { clearSessionCookie, setSessionCookie, userFromRequest } from "@/server/session";
import * as workspaces from "@/server/workspaces";

type Method = "GET" | "POST" | "PATCH" | "DELETE";

interface Ctx {
  request: NextRequest;
  params: Record<string, string>;
  body: Record<string, unknown>;
  /** Present on every route not marked public. */
  user: UserRow;
}

type Handler = (ctx: Ctx) => unknown | Promise<unknown>;

interface Route {
  method: Method;
  pattern: string[];
  handler: Handler;
  public?: boolean;
}

const routes: Route[] = [];

function route(method: Method, path: string, handler: Handler, opts?: { public?: boolean }) {
  routes.push({ method, pattern: path.split("/").filter(Boolean), handler, public: opts?.public });
}

const ok = { ok: true };

// --- Health & first run ---------------------------------------------------
route("GET", "health", () => ({ ok: true, setup: auth.isSetupComplete() }), { public: true });

route(
  "POST",
  "setup",
  ({ request, body }) => {
    const result = auth.completeSetup(body);
    const response = NextResponse.json(result);
    setSessionCookie(request, response, auth.createSession(result.user.id));
    return response;
  },
  { public: true },
);

// --- Auth -----------------------------------------------------------------
route(
  "POST",
  "auth/login",
  ({ request, body }) => {
    const profile = auth.login(body);
    const response = NextResponse.json({ user: profile });
    setSessionCookie(request, response, auth.createSession(profile.id));
    return response;
  },
  { public: true },
);

route(
  "POST",
  "auth/register",
  ({ request, body }) => {
    const profile = auth.register(body);
    const response = NextResponse.json({ user: profile });
    setSessionCookie(request, response, auth.createSession(profile.id));
    return response;
  },
  { public: true },
);

route(
  "POST",
  "auth/logout",
  ({ request }) => {
    auth.deleteSession(request.cookies.get(auth.SESSION_COOKIE)?.value);
    const response = NextResponse.json(ok);
    clearSessionCookie(response);
    return response;
  },
  { public: true },
);

// --- Invites addressed to me -----------------------------------------------
route("GET", "me/invites", ({ user }) => workspaces.myInvites(user));
route("GET", "invites/:id/preview", ({ params }) => workspaces.invitePreview(params.id), {
  public: true,
});
route("POST", "invites/:id/accept", ({ user, params }) => workspaces.acceptInvite(user, params.id));
route("DELETE", "invites/:id", ({ user, params }) => {
  workspaces.revokeInvite(user, params.id);
  return ok;
});

// --- Workspaces -------------------------------------------------------------
route("POST", "workspaces", ({ user, body }) =>
  workspaces.createWorkspace(user.id, body.name, body.slug),
);
route("PATCH", "workspaces/:id", ({ user, params, body }) =>
  workspaces.renameWorkspace(user.id, params.id, body.name),
);
route("DELETE", "workspaces/:id", ({ user, params }) => {
  workspaces.deleteWorkspace(user.id, params.id);
  return ok;
});
route("POST", "workspaces/:id/leave", ({ user, params }) => {
  workspaces.leaveWorkspace(user.id, params.id);
  return ok;
});
route("GET", "workspaces/:id/invites", ({ user, params }) =>
  workspaces.listInvites(user.id, params.id),
);
route("POST", "workspaces/:id/invites", ({ user, params, body }) =>
  workspaces.createInvite(user.id, params.id, body),
);
route("POST", "workspaces/:id/projects", ({ user, params, body }) =>
  workspaces.createProject(user.id, params.id, body),
);
route("PATCH", "projects/:id", ({ user, params, body }) => workspaces.updateProject(user.id, params.id, body));
route("GET", "projects/:id/members", ({ user, params }) => workspaces.listProjectMembers(user.id, params.id));
route("POST", "projects/:id/members", ({ user, params, body }) =>
  workspaces.addProjectMember(user.id, params.id, body),
);
route("DELETE", "projects/:id/members/:userId", ({ user, params }) =>
  workspaces.removeProjectMember(user.id, params.id, params.userId),
);
route("GET", "workspaces/:id/slack", ({ user, params }) => slack.getSlackSettings(user.id, params.id));
route("POST", "workspaces/:id/slack", ({ user, params, body }) => slack.saveSlackSettings(user.id, params.id, body));
route("DELETE", "workspaces/:id/slack", ({ user, params }) => {
  slack.disconnectSlack(user.id, params.id);
  return ok;
});
route("GET", "slack/link/:code", ({ user, params }) => slack.previewLink(user.id, params.code));
route("POST", "slack/link/:code", ({ user, params }) => slack.confirmLink(user.id, params.code));
route("GET", "workspaces/:id/labels", ({ user, params }) => labels.listLabels(user.id, params.id));
route("POST", "workspaces/:id/labels", ({ user, params, body }) => labels.createLabel(user.id, params.id, body));
route("PATCH", "labels/:id", ({ user, params, body }) => labels.updateLabel(user.id, params.id, body));
route("DELETE", "labels/:id", ({ user, params }) => labels.deleteLabel(user.id, params.id));
route("GET", "workspaces/:id/issues", ({ user, params }) =>
  issues.listWorkspaceIssues(user.id, params.id),
);
route("GET", "workspaces/:id/activities", ({ user, params, request }) =>
  issues.listActivities(user.id, params.id, Number(request.nextUrl.searchParams.get("limit") ?? 12)),
);
route("GET", "workspaces/:id/search", ({ user, params, request }) =>
  issues.searchIssues(user.id, params.id, request.nextUrl.searchParams.get("q") ?? ""),
);

// --- Members ----------------------------------------------------------------
route("PATCH", "members/:id", ({ user, params, body }) => {
  workspaces.changeMemberRole(user.id, params.id, body.role);
  return ok;
});
route("DELETE", "members/:id", ({ user, params }) => {
  workspaces.removeMember(user.id, params.id);
  return ok;
});

// --- Issues -----------------------------------------------------------------
route("GET", "projects/:id/issues", ({ user, params }) =>
  issues.listProjectIssues(user.id, params.id),
);
route("POST", "projects/:id/issues", ({ user, params, body }) =>
  issues.createIssue(user.id, params.id, body),
);
route("GET", "issues/:id", ({ user, params }) => issues.getIssueDetail(user.id, params.id));
route("PATCH", "issues/:id", ({ user, params, body }) =>
  issues.updateIssue(user.id, params.id, body),
);
route("DELETE", "issues/:id", ({ user, params }) => {
  issues.deleteIssue(user.id, params.id);
  return ok;
});
route("GET", "issues/:id/subtasks", ({ user, params }) => issues.listSubtasks(user.id, params.id));
route("GET", "issues/:id/comments", ({ user, params }) => issues.listComments(user.id, params.id));
route("POST", "issues/:id/comments", ({ user, params, body }) => {
  issues.addComment(user.id, params.id, body.body);
  return ok;
});
route("PATCH", "comments/:id", ({ user, params, body }) => {
  issues.editComment(user.id, params.id, body.body);
  return ok;
});
route("DELETE", "comments/:id", ({ user, params }) => {
  issues.deleteComment(user.id, params.id);
  return ok;
});
route("GET", "issues/:id/links", ({ user, params }) => issues.listLinks(user.id, params.id));
route("POST", "issues/:id/links", ({ user, params, body }) => {
  issues.addLink(user.id, params.id, body);
  return ok;
});
route("DELETE", "links/:id", ({ user, params }) => {
  issues.removeLink(user.id, params.id);
  return ok;
});
route("GET", "issues/:id/time", ({ user, params }) => issues.listTimeEntries(user.id, params.id));
route("POST", "issues/:id/time", ({ user, params, body }) => {
  issues.addTimeEntry(user.id, params.id, body);
  return ok;
});

// --- Subscriptions, inbox -------------------------------------------------------
route("GET", "issues/:id/subscription", ({ user, params }) => ({
  subscribed: notifications.isSubscribed(user.id, params.id),
}));
route("PATCH", "issues/:id/subscription", ({ user, params, body }) =>
  notifications.setSubscribed(user.id, params.id, Boolean(body.subscribed)),
);
route("GET", "workspaces/:id/inbox", ({ user, params }) =>
  notifications.listInbox(user.id, params.id),
);
route("GET", "workspaces/:id/inbox/unread", ({ user, params }) =>
  notifications.unreadCount(user.id, params.id),
);
route("POST", "workspaces/:id/inbox/read", ({ user, params, body }) =>
  notifications.markRead(user.id, params.id, body.ids),
);
route("DELETE", "attachments/:id", ({ user, params }) => {
  attachments.deleteAttachment(user.id, params.id);
  return ok;
});

// --- Workflow statuses -------------------------------------------------------------
route("GET", "projects/:id/statuses", ({ user, params }) => statuses.listStatuses(user.id, params.id));
route("POST", "projects/:id/statuses", ({ user, params, body }) =>
  statuses.createStatus(user.id, params.id, body),
);
route("PATCH", "statuses/:id", ({ user, params, body }) => statuses.updateStatus(user.id, params.id, body));
route("DELETE", "statuses/:id", ({ user, params, request }) => {
  statuses.deleteStatus(user.id, params.id, request.nextUrl.searchParams.get("move_to"));
  return ok;
});

// --- Saved views ------------------------------------------------------------------
route("GET", "workspaces/:id/views", ({ user, params }) => views.listViews(user.id, params.id));
route("POST", "workspaces/:id/views", ({ user, params, body }) =>
  views.createView(user.id, params.id, body),
);
route("DELETE", "views/:id", ({ user, params }) => {
  views.deleteView(user.id, params.id);
  return ok;
});

// --- Webhooks and automation rules -----------------------------------------------
route("GET", "workspaces/:id/webhooks", ({ user, params }) =>
  webhooks.listWebhooks(user.id, params.id),
);
route("POST", "workspaces/:id/webhooks", ({ user, params, body }) =>
  webhooks.createWebhook(user.id, params.id, body),
);
route("DELETE", "webhooks/:id", ({ user, params }) => {
  webhooks.deleteWebhook(user.id, params.id);
  return ok;
});
route("GET", "projects/:id/rules", ({ user, params }) => automations.listRules(user.id, params.id));
route("POST", "projects/:id/rules", ({ user, params, body }) =>
  automations.createRule(user.id, params.id, body),
);
route("DELETE", "rules/:id", ({ user, params }) => {
  automations.deleteRule(user.id, params.id);
  return ok;
});

// --- API keys -----------------------------------------------------------------
route("GET", "me/api-keys", ({ user }) => apiKeys.listApiKeys(user.id));
route("POST", "me/api-keys", ({ user, body }) => apiKeys.createApiKey(user.id, body.name));
route("DELETE", "me/api-keys/:id", ({ user, params }) => {
  apiKeys.revokeApiKey(user.id, params.id);
  return ok;
});

// --- Instance admin ---------------------------------------------------------
route("GET", "admin/settings", ({ user }) => {
  if (!user.is_instance_admin) throw new HttpError(403, "Instance admins only.");
  return { signup_mode: auth.signupMode() };
});
route("PATCH", "admin/settings", ({ user, body }) => ({
  signup_mode: auth.setSignupMode(user, body.signup_mode),
}));

// ---------------------------------------------------------------------------
function match(method: string, segments: string[]) {
  let pathMatched = false;
  for (const r of routes) {
    if (r.pattern.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const hit = r.pattern.every((part, i) => {
      if (part.startsWith(":")) {
        params[part.slice(1)] = decodeURIComponent(segments[i]);
        return true;
      }
      return part === segments[i];
    });
    if (!hit) continue;
    pathMatched = true;
    if (r.method === method) return { route: r, params };
  }
  return { route: null, params: {}, pathMatched };
}

/**
 * Mutating requests must be JSON from this origin. Browsers can't send a
 * cross-site JSON POST without a CORS preflight, which this API never grants,
 * so together with SameSite=Lax cookies this blocks CSRF.
 */
function checkSameOrigin(request: NextRequest, viaApiKey: boolean) {
  const origin = request.headers.get("origin");
  // API-key requests carry no cookies, so cross-site forgery doesn't apply.
  if (viaApiKey) return;
  if (origin) {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    try {
      if (new URL(origin).host !== host) throw new HttpError(403, "Cross-site request blocked.");
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(403, "Cross-site request blocked.");
    }
  }
  const type = request.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) {
    throw new HttpError(415, "Send JSON (Content-Type: application/json).");
  }
}

export async function handle(request: NextRequest, segments: string[]) {
  try {
    const method = request.method.toUpperCase();
    const { route: r, params, pathMatched } = match(method, segments);
    if (!r) {
      return NextResponse.json(
        { error: pathMatched ? "Method not allowed." : "Not found." },
        { status: pathMatched ? 405 : 404 },
      );
    }

    const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const apiUser = bearer ? apiKeys.userFromApiKey(bearer) : null;
    if (bearer && !apiUser) throw unauthorized("That API key isn't valid.");

    let body: Record<string, unknown> = {};
    if (method !== "GET") {
      checkSameOrigin(request, Boolean(apiUser));
      const text = await request.text();
      if (text) {
        try {
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
          else throw badRequest("Expected a JSON object.");
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw badRequest("Invalid JSON.");
        }
      }
    }

    const user = apiUser ?? userFromRequest(request);
    if (!r.public && !user) throw unauthorized();

    const result = await r.handler({ request, params, body, user: user as UserRow });
    if (result instanceof NextResponse) return result;
    return NextResponse.json(result ?? ok, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api]", error);
    return NextResponse.json({ error: "Something went wrong on the server." }, { status: 500 });
  }
}
