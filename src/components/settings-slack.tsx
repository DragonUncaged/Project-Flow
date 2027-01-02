"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Copy, MessageSquare } from "lucide-react";
import { toast } from "sonner";

import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";

interface SlackSettings {
  connected: boolean;
  team_id: string | null;
  team_name: string | null;
  has_bot_token: boolean;
  default_project_id: string | null;
  app_url: string | null;
  manifest: unknown;
}

function copy(text: string, what: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${what} copied`),
    () => toast.error("Couldn't copy. Select the text and copy it instead."),
  );
}

/** Workspace admins connect a Slack app so people can file issues from Slack. */
export function SlackCard() {
  const { workspace, projects } = useWorkspace();
  const queryClient = useQueryClient();
  const key = ["slack-settings", workspace.id];
  const settings = useQuery({ queryKey: key, queryFn: () => api<SlackSettings>(`workspaces/${workspace.id}/slack`) });
  const [secret, setSecret] = useState("");
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const data = settings.data;

  async function save(body: Record<string, unknown>, done: string) {
    setSaving(true);
    try {
      const next = await api<SlackSettings>(`workspaces/${workspace.id}/slack`, { body });
      queryClient.setQueryData(key, next);
      setSecret("");
      setToken("");
      toast.success(done);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect Slack? Slack commands will stop working until you connect it again.")) return;
    try {
      await api(`workspaces/${workspace.id}/slack`, { method: "DELETE" });
      queryClient.invalidateQueries({ queryKey: key });
      toast.success("Slack disconnected");
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  if (!data) return null;
  const manifest = JSON.stringify(data.manifest, null, 2);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageSquare className="size-4" /> Slack
        </CardTitle>
        <CardDescription>
          Let people file issues from Slack with <code>/projectflow MA Fix the login page</code> or the
          <strong> Create issue</strong> action on any message. Each issue is created as the person who
          asked, with their own access.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!data.app_url && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
            Set <code>APP_URL</code> on the server (for example <code>https://pm.example.com</code>) so the
            Slack app knows where to reach ProjectFlow and replies can link to issues.
          </p>
        )}
        <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground">
          <li>
            In Slack, go to <strong>api.slack.com/apps</strong>, choose <strong>Create New App → From a manifest</strong>,
            pick your Slack workspace and paste the manifest below.
          </li>
          <li>Install the app to your Slack workspace.</li>
          <li>
            Paste the <strong>Signing Secret</strong> (Basic Information) and the <strong>Bot User OAuth Token</strong>{" "}
            (OAuth &amp; Permissions) here. With the token, people are matched to ProjectFlow by email; without it,
            each person links their account once with <code>/projectflow link</code>.
          </li>
        </ol>
        <div className="relative">
          <pre className="max-h-48 overflow-auto rounded-md border bg-muted/40 p-3 text-xs">{manifest}</pre>
          <Button
            size="sm"
            variant="outline"
            className="absolute right-2 top-2"
            onClick={() => copy(manifest, "Manifest")}
          >
            <Copy /> Copy
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="slack-secret">Signing Secret</Label>
            <Input
              id="slack-secret"
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={data.connected ? "Saved. Paste a new one to change it" : "32 letters and digits"}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="slack-token">Bot token (optional)</Label>
            <Input
              id="slack-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={data.has_bot_token ? "Saved. Paste a new one to change it" : "xoxb-…"}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={saving || (!secret && !token && data.connected) || (!data.connected && !secret)}
            onClick={() =>
              save(
                { ...(secret ? { signing_secret: secret } : {}), ...(token ? { bot_token: token } : {}) },
                data.connected ? "Slack settings saved" : "Slack connected",
              )
            }
          >
            {data.connected ? "Save" : "Connect Slack"}
          </Button>
          {data.connected && (
            <Button variant="ghost" onClick={disconnect}>
              Disconnect
            </Button>
          )}
        </div>

        {data.connected && (
          <div className="space-y-3 border-t pt-4">
            <p className="text-muted-foreground">
              {data.team_id
                ? `Connected to Slack workspace ${data.team_name ?? data.team_id}.`
                : "Waiting for the first command from Slack to finish connecting."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Label>Default project</Label>
              <Select
                value={data.default_project_id ?? "none"}
                onValueChange={(v) =>
                  save({ default_project_id: v === "none" ? null : v }, "Default project saved")
                }
              >
                <SelectTrigger className="w-60">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None (people must type a key)</SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} ({p.key})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">
              The Create issue action files into the default project. To post new and closed issues to a Slack
              channel, add a Slack webhook under Webhooks.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** How to connect an AI assistant (Claude, Cursor and others) through the built-in MCP server. */
export function McpCard() {
  const [origin] = useState(() => (typeof window === "undefined" ? "" : window.location.origin));
  const url = `${origin}/api/mcp`;
  const config = JSON.stringify(
    {
      mcpServers: {
        projectflow: { type: "http", url, headers: { Authorization: "Bearer pf_your_api_key" } },
      },
    },
    null,
    2,
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Bot className="size-4" /> Connect an AI assistant
        </CardTitle>
        <CardDescription>
          ProjectFlow has a built-in MCP server, so assistants like Claude or Cursor can list, search,
          create and update issues as you. Make an API key above, then add this to the assistant&apos;s MCP
          settings with your key in place of <code>pf_your_api_key</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="relative text-sm">
        <pre className="overflow-auto rounded-md border bg-muted/40 p-3 text-xs">{config}</pre>
        <Button size="sm" variant="outline" className="absolute right-8 top-2" onClick={() => copy(config, "Settings")}>
          <Copy /> Copy
        </Button>
      </CardContent>
    </Card>
  );
}
