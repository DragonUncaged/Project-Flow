import { exec, many, newId, now, one } from "@/server/db";
import { badRequest, notFound } from "@/server/errors";
import { canSeeProject, requireProjectAccess } from "@/server/permissions";
import { requireStatus } from "@/server/statuses";
import type { IssuePriority } from "@/lib/database.types";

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
  enabled: boolean;
  created_by: string;
  created_at: string;
}

const TRIGGERS: Trigger[] = ["issue_created", "status_changed"];
const ACTIONS: Action[] = ["assign_actor", "assign_user", "set_priority", "add_label", "set_status"];
const PRIORITIES: IssuePriority[] = ["urgent", "high", "medium", "low", "none"];

export async function listRules(userId: string, projectId: string) {
  await requireProjectAccess(userId, projectId);
  return await many<RuleRow>(
    "select * from projectflow.automation_rules where project_id = $1 order by created_at asc",
    [projectId],
  );
}

export async function createRule(
  userId: string,
  projectId: string,
  input: { trigger?: unknown; trigger_value?: unknown; action?: unknown; action_value?: unknown },
) {
  const { workspaceId } = await requireProjectAccess(userId, projectId, "admin");
  const trigger = input.trigger as Trigger;
  const action = input.action as Action;
  if (!TRIGGERS.includes(trigger)) throw badRequest("Unknown trigger.");
  if (!ACTIONS.includes(action)) throw badRequest("Unknown action.");

  let triggerValue: string | null = null;
  if (trigger === "status_changed") {
    triggerValue = (await requireStatus(projectId, input.trigger_value)).key;
  }

  let actionValue: string | null = null;
  switch (action) {
    case "assign_user": {
      actionValue = String(input.action_value ?? "");
      const member = await one(
        "select 1 from projectflow.workspace_members where workspace_id = $1 and user_id = $2",
        [workspaceId, actionValue],
      );
      if (!member) throw badRequest("Pick a member of this workspace.");
      break;
    }
    case "set_priority":
      actionValue = String(input.action_value ?? "");
      if (!PRIORITIES.includes(actionValue as IssuePriority)) throw badRequest("Pick a priority.");
      break;
    case "add_label":
      actionValue = String(input.action_value ?? "")
        .trim()
        .toLowerCase();
      if (actionValue.length < 1 || actionValue.length > 40)
        throw badRequest("Labels are 1 to 40 characters.");
      break;
    case "set_status":
      actionValue = (await requireStatus(projectId, input.action_value)).key;
      if (trigger === "status_changed") {
        throw badRequest("A status change can't set another status; that could loop.");
      }
      break;
    case "assign_actor":
      break;
  }

  const id = newId();
  await exec(
    `insert into projectflow.automation_rules (id, project_id, trigger, trigger_value, action, action_value, created_by, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, projectId, trigger, triggerValue, action, actionValue, userId, now()],
  );
  return await one<RuleRow>("select * from projectflow.automation_rules where id = $1", [id]);
}

export async function deleteRule(userId: string, ruleId: string) {
  const rule = await one<{ project_id: string }>(
    "select project_id from projectflow.automation_rules where id = $1",
    [ruleId],
  );
  if (!rule) throw notFound();
  await requireProjectAccess(userId, rule.project_id, "admin");
  await exec("delete from projectflow.automation_rules where id = $1", [ruleId]);
}

/**
 * Work out what the matching rules change. `current` is the issue as it will
 * be written; the returned patch is merged on top of it.
 */
export async function applyRules(input: {
  projectId: string;
  workspaceId: string;
  trigger: Trigger;
  status: string;
  labels: string[];
  actorId: string;
}): Promise<{ assignee_id?: string; priority?: string; labels?: string[]; status?: string }> {
  const rules = await many<RuleRow>(
    "select * from projectflow.automation_rules where project_id = $1 and trigger = $2 and enabled order by created_at asc",
    [input.projectId, input.trigger],
  );
  const patch: { assignee_id?: string; priority?: string; labels?: string[]; status?: string } = {};
  const isMember = async (id: string) =>
    Boolean(
      await one("select 1 from projectflow.workspace_members where workspace_id = $1 and user_id = $2", [
        input.workspaceId,
        id,
      ]),
    ) && (await canSeeProject(id, input.projectId));

  for (const rule of rules) {
    if (rule.trigger === "status_changed" && rule.trigger_value !== input.status) continue;
    switch (rule.action) {
      case "assign_actor":
        patch.assignee_id = input.actorId;
        break;
      case "assign_user":
        if (rule.action_value && (await isMember(rule.action_value))) patch.assignee_id = rule.action_value;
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
