"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Trash2, Webhook, Workflow } from "lucide-react";
import { toast } from "sonner";

import { useProjectStatuses, useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/lib/api";
import { PRIORITIES } from "@/lib/constants";
import { timeAgo } from "@/lib/utils";

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied");
  } catch {
    toast.message(text);
  }
}

/** Shown once after creating a key or webhook. */
function SecretOnce({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
      <p className="font-medium">{label}</p>
      <p className="text-xs text-muted-foreground">Copy it now. It won&apos;t be shown again.</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs">{value}</code>
        <Button size="icon" variant="ghost" className="size-7" aria-label="Copy" onClick={() => copy(value)}>
          <Copy className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function ApiKeysCard() {
  const queryClient = useQueryClient();
  const { data: keys } = useQuery({
    queryKey: ["api-keys"],
    queryFn: () =>
      api<{ id: string; name: string; prefix: string; created_at: string; last_used_at: string | null }[]>(
        "me/api-keys",
      ),
  });
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    try {
      const key = await api<{ token: string }>("me/api-keys", { body: { name } });
      setCreated(key.token);
      setName("");
      queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function revoke(id: string) {
    await api(`me/api-keys/${id}`, { method: "DELETE" }).catch((e: Error) => toast.error(e.message));
    queryClient.invalidateQueries({ queryKey: ["api-keys"] });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4" /> API keys
        </CardTitle>
        <CardDescription>
          Personal keys for scripts, the MCP server and other tools. A key can
          do what you can do. Send it as <code>Authorization: Bearer &lt;key&gt;</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {created && <SecretOnce label="Your new API key" value={created} />}
        <form onSubmit={create} className="flex max-w-md gap-2">
          <Input placeholder="Key name, e.g. CI" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim()}>
            Create key
          </Button>
        </form>
        <div className="divide-y rounded-md border text-sm">
          {keys?.length === 0 && <p className="p-3 text-muted-foreground">No keys yet.</p>}
          {keys?.map((key) => (
            <div key={key.id} className="flex items-center gap-3 p-3">
              <span className="font-medium">{key.name}</span>
              <code className="text-xs text-muted-foreground">{key.prefix}…</code>
              <span className="ml-auto text-xs text-muted-foreground">
                {key.last_used_at ? `used ${timeAgo(key.last_used_at)}` : "never used"}
              </span>
              <Button variant="ghost" size="icon" className="size-7" aria-label={`Revoke ${key.name}`} onClick={() => revoke(key.id)}>
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
export function WebhooksCard() {
  const { workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const key = ["webhooks", workspace.id];
  const { data: hooks } = useQuery({
    queryKey: key,
    queryFn: () =>
      api<{ id: string; url: string; kind: "json" | "ntfy" | "slack"; last_status: string | null }[]>(
        `workspaces/${workspace.id}/webhooks`,
      ),
  });
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<"json" | "ntfy" | "slack">("json");
  const [secret, setSecret] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    try {
      const hook = await api<{ secret: string }>(`workspaces/${workspace.id}/webhooks`, { body: { url, kind } });
      if (kind === "json") setSecret(hook.secret);
      setUrl("");
      queryClient.invalidateQueries({ queryKey: key });
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function remove(id: string) {
    await api(`webhooks/${id}`, { method: "DELETE" }).catch((e: Error) => toast.error(e.message));
    queryClient.invalidateQueries({ queryKey: key });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Webhook className="size-4" /> Webhooks and alerts
        </CardTitle>
        <CardDescription>
          Send issue and comment events to another app. JSON webhooks are
          signed with <code>X-ProjectFlow-Signature</code>; ntfy sends a short
          push message to an ntfy topic URL; Slack posts to a channel through a
          Slack incoming webhook. Private projects only go to JSON webhooks.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {secret && <SecretOnce label="Signing secret for the new webhook" value={secret} />}
        <form onSubmit={create} className="flex flex-wrap gap-2">
          <Select value={kind} onValueChange={(v) => setKind(v as "json" | "ntfy" | "slack")}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="json">JSON</SelectItem>
              <SelectItem value="ntfy">ntfy</SelectItem>
              <SelectItem value="slack">Slack channel</SelectItem>
            </SelectContent>
          </Select>
          <Input
            className="min-w-64 flex-1"
            placeholder={
              kind === "ntfy"
                ? "https://ntfy.sh/your-topic"
                : kind === "slack"
                  ? "https://hooks.slack.com/services/…"
                  : "https://example.com/hooks/projectflow"
            }
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button type="submit" disabled={!url.trim()}>
            Add
          </Button>
        </form>
        <div className="divide-y rounded-md border text-sm">
          {hooks?.length === 0 && <p className="p-3 text-muted-foreground">No webhooks yet.</p>}
          {hooks?.map((hook) => (
            <div key={hook.id} className="flex items-center gap-3 p-3">
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs uppercase">{hook.kind}</span>
              <span className="min-w-0 flex-1 truncate">{hook.url}</span>
              <span className="text-xs text-muted-foreground">{hook.last_status ?? "not sent yet"}</span>
              <Button variant="ghost" size="icon" className="size-7" aria-label="Remove webhook" onClick={() => remove(hook.id)}>
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
type Rule = {
  id: string;
  trigger: "issue_created" | "status_changed";
  trigger_value: string | null;
  action: "assign_actor" | "assign_user" | "set_priority" | "add_label" | "set_status";
  action_value: string | null;
};

const ACTION_LABELS: Record<Rule["action"], string> = {
  assign_actor: "assign it to whoever made the change",
  assign_user: "assign it to",
  set_priority: "set priority to",
  add_label: "add the label",
  set_status: "set status to",
};

export function AutomationsCard() {
  const { projects, members } = useWorkspace();
  const queryClient = useQueryClient();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const statuses = useProjectStatuses(projectId);
  const key = ["rules", projectId];
  const { data: rules } = useQuery({
    enabled: Boolean(projectId),
    queryKey: key,
    queryFn: () => api<Rule[]>(`projects/${projectId}/rules`),
  });
  const [trigger, setTrigger] = useState<Rule["trigger"]>("status_changed");
  const [triggerValue, setTriggerValue] = useState("in_progress");
  const [action, setAction] = useState<Rule["action"]>("assign_actor");
  const [actionValue, setActionValue] = useState("");

  const statusLabel = (v: string | null) => statuses.find((s) => s.value === v)?.label ?? v;
  const memberName = (id: string | null) => members.find((m) => m.user_id === id)?.profile?.full_name ?? "someone";

  function describe(rule: Rule) {
    const when = rule.trigger === "issue_created" ? "When an issue is created" : `When an issue moves to ${statusLabel(rule.trigger_value)}`;
    let value = "";
    if (rule.action === "assign_user") value = ` ${memberName(rule.action_value)}`;
    else if (rule.action === "set_status") value = ` ${statusLabel(rule.action_value)}`;
    else if (rule.action_value) value = ` ${rule.action_value}`;
    return `${when}, ${ACTION_LABELS[rule.action]}${value}`;
  }

  async function create(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api(`projects/${projectId}/rules`, {
        body: { trigger, trigger_value: triggerValue, action, action_value: actionValue },
      });
      setActionValue("");
      queryClient.invalidateQueries({ queryKey: key });
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function remove(id: string) {
    await api(`rules/${id}`, { method: "DELETE" }).catch((e: Error) => toast.error(e.message));
    queryClient.invalidateQueries({ queryKey: key });
  }

  if (projects.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Workflow className="size-4" /> Automations
        </CardTitle>
        <CardDescription>
          Simple rules per project. Rules run once per change and never set off other rules.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Select value={projectId} onValueChange={setProjectId}>
          <SelectTrigger className="w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="divide-y rounded-md border text-sm">
          {rules?.length === 0 && <p className="p-3 text-muted-foreground">No rules for this project.</p>}
          {rules?.map((rule) => (
            <div key={rule.id} className="flex items-center gap-3 p-3">
              <span className="flex-1">{describe(rule)}</span>
              <Button variant="ghost" size="icon" className="size-7" aria-label="Delete rule" onClick={() => remove(rule.id)}>
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>

        <form onSubmit={create} className="flex flex-wrap items-center gap-2 text-sm">
          <span>When</span>
          <Select value={trigger} onValueChange={(v) => setTrigger(v as Rule["trigger"])}>
            <SelectTrigger className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="issue_created">an issue is created</SelectItem>
              <SelectItem value="status_changed">an issue moves to</SelectItem>
            </SelectContent>
          </Select>
          {trigger === "status_changed" && (
            <Select value={triggerValue} onValueChange={setTriggerValue}>
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statuses.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <span>then</span>
          <Select
            value={action}
            onValueChange={(v) => {
              setAction(v as Rule["action"]);
              setActionValue("");
            }}
          >
            <SelectTrigger className="w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(ACTION_LABELS) as Rule["action"][])
                .filter((a) => !(trigger === "status_changed" && a === "set_status"))
                .map((a) => (
                  <SelectItem key={a} value={a}>
                    {ACTION_LABELS[a]}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {action === "assign_user" && (
            <Select value={actionValue} onValueChange={setActionValue}>
              <SelectTrigger className="w-44">
                <SelectValue placeholder="Pick a person" />
              </SelectTrigger>
              <SelectContent>
                {members.map((m) => (
                  <SelectItem key={m.user_id} value={m.user_id}>
                    {m.profile?.full_name ?? m.user_id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {action === "set_priority" && (
            <Select value={actionValue} onValueChange={setActionValue}>
              <SelectTrigger className="w-36">
                <SelectValue placeholder="Priority" />
              </SelectTrigger>
              <SelectContent>
                {PRIORITIES.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {action === "set_status" && (
            <Select value={actionValue} onValueChange={setActionValue}>
              <SelectTrigger className="w-36">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {statuses.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {action === "add_label" && (
            <Input className="w-36" placeholder="label" value={actionValue} onChange={(e) => setActionValue(e.target.value)} />
          )}
          <Button
            type="submit"
            size="sm"
            disabled={["assign_user", "set_priority", "set_status", "add_label"].includes(action) && !actionValue}
          >
            Add rule
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
