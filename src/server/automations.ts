import { getDb, newId, now } from "@/server/db";
import { badRequest, notFound } from "@/server/errors";
import { projectWorkspace, requireAdmin, requireMember } from "@/server/permissions";
import type { IssuePriority, IssueStatus } from "@/lib/database.types";

/**
 * Simple "when this happens, do that" rules per project, in the spirit of
 * Kanboard's automatic actions. Rules run once per change and never trigger
 * other rules, so they can't loop.
 */
export type Trigger = "issue_created" | "status_changed";
export type Action = "assign_actor" | "assign_user" | "set_priority" | "add_label" | "set_status";

export interface RuleRow {
  id: string;
  project_id: string;
  trigger: Trigger;
  trigger_value: string | null;
  action: Action;
  action_value: string | null;
  enabled: number;
  created_by: string;
  created_at: string;
}

const TRIGGERS: Trigger[] = ["issue_created", "status_changed"];
const ACTIONS: Action[] = ["assign_actor", "assign_user", "set_priority", "add_label", "set_status"];
const STATUSES: IssueStatus[] = ["backlog", "todo", "in_progress", "in_review", "done"];
const PRIORITIES: IssuePriority[] = ["urgent", "high", "medium", "low"];

export function listRules(userId: string, projectId: string) {
  requireMember(userId, projectWorkspace(projectId));
  return (
    getDb()
      .prepare("select * from automation_rules where project_id = ? order by created_at asc")
      .all(projectId) as RuleRow[]
  ).map((r) => ({ ...r, enabled: Boolean(r.enabled) }));
}

export function createRule(
  userId: string,
  projectId: string,
  input: { trigger?: unknown; trigger_value?: unknown; action?: unknown; action_value?: unknown },
) {
  const workspaceId = projectWorkspace(projectId);
  requireAdmin(userId, workspaceId);
  const trigger = input.trigger as Trigger;
  const action = input.action as Action;
  if (!TRIGGERS.includes(trigger)) throw badRequest("Unknown trigger.");
  if (!ACTIONS.includes(action)) throw badRequest("Unknown action.");

  let triggerValue: string | null = null;
  if (trigger === "status_changed") {
    triggerValue = String(input.trigger_value ?? "");
    if (!STATUSES.includes(triggerValue as IssueStatus)) throw badRequest("Pick the status that starts the rule.");
  }

  let actionValue: string | null = null;
  switch (action) {
    case "assign_user": {
      actionValue = String(input.action_value ?? "");
      const member = getDb()
        .prepare("select 1 from workspace_members where workspace_id = ? and user_id = ?")
        .get(workspaceId, actionValue);
      if (!member) throw badRequest("Pick a member of this workspace.");
      break;
    }
    case "set_priority":
      actionValue = String(input.action_value ?? "");
      if (!PRIORITIES.includes(actionValue as IssuePriority)) throw badRequest("Pick a priority.");
      break;
    case "add_label":
      actionValue = String(input.action_value ?? "").trim().toLowerCase();
      if (actionValue.length < 1 || actionValue.length > 40) throw badRequest("Labels are 1 to 40 characters.");
      break;
    case "set_status":
      actionValue = String(input.action_value ?? "");
      if (!STATUSES.includes(actionValue as IssueStatus)) throw badRequest("Pick a status.");
      if (trigger === "status_changed") {
        throw badRequest("A status change can't set another status; that could loop.");
      }
      break;
    case "assign_actor":
      break;
  }

  const id = newId();
  getDb()
    .prepare(
      `insert into automation_rules (id, project_id, trigger, trigger_value, action, action_value, created_by, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, projectId, trigger, triggerValue, action, actionValue, userId, now());
  return getDb().prepare("select * from automation_rules where id = ?").get(id) as RuleRow;
}

export function deleteRule(userId: string, ruleId: string) {
  const rule = getDb().prepare("select project_id from automation_rules where id = ?").get(ruleId) as
    | { project_id: string }
    | undefined;
  if (!rule) throw notFound();
  requireAdmin(userId, projectWorkspace(rule.project_id));
  getDb().prepare("delete from automation_rules where id = ?").run(ruleId);
}

/**
 * Work out what the matching rules change. `current` is the issue as it will
 * be written; the returned patch is merged on top of it.
 */
export function applyRules(input: {
  projectId: string;
  workspaceId: string;
  trigger: Trigger;
  status: string;
  labels: string[];
  actorId: string;
}): { assignee_id?: string; priority?: string; labels?: string[]; status?: string } {
  const rules = getDb()
    .prepare("select * from automation_rules where project_id = ? and trigger = ? and enabled = 1 order by created_at asc")
    .all(input.projectId, input.trigger) as RuleRow[];
  const patch: { assignee_id?: string; priority?: string; labels?: string[]; status?: string } = {};
  const isMember = (id: string) =>
    Boolean(
      getDb()
        .prepare("select 1 from workspace_members where workspace_id = ? and user_id = ?")
        .get(input.workspaceId, id),
    );

  for (const rule of rules) {
    if (rule.trigger === "status_changed" && rule.trigger_value !== input.status) continue;
    switch (rule.action) {
      case "assign_actor":
        patch.assignee_id = input.actorId;
        break;
      case "assign_user":
        if (rule.action_value && isMember(rule.action_value)) patch.assignee_id = rule.action_value;
        break;
      case "set_priority":
        if (rule.action_value) patch.priority = rule.action_value;
        break;
      case "add_label": {
        const base = patch.labels ?? input.labels;
        if (rule.action_value && !base.includes(rule.action_value)) {
          patch.labels = [...base, rule.action_value];
        }
        break;
      }
      case "set_status":
        if (rule.action_value) patch.status = rule.action_value;
        break;
    }
  }
  return patch;
}
