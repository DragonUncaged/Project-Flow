"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { ServerAdminCard } from "@/components/server-admin-card";
import { WorkflowCard } from "@/components/workflow-card";
import { LabelsCard, ProjectAccessCard } from "@/components/settings-access";
import { ApiKeysCard, AutomationsCard, WebhooksCard } from "@/components/settings-integrations";
import { McpCard, SlackCard } from "@/components/settings-slack";
import { useWorkspace } from "@/components/workspace-context";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";

export default function SettingsPage() {
  const { workspace, role, isInstanceAdmin } = useWorkspace();
  const router = useRouter();

  const [name, setName] = useState(workspace.name);
  const [saving, setSaving] = useState(false);

  const isOwner = role === "owner";
  const isAdmin = isOwner || role === "admin";

  async function handleRename(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    let error: Error | null = null;
    try {
      await api(`workspaces/${workspace.id}`, { method: "PATCH", body: { name: name.trim() } });
    } catch (e) {
      error = e as Error;
    }
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Workspace renamed");
      router.refresh();
    }
    setSaving(false);
  }

  async function handleDelete() {
    try {
      await api(`workspaces/${workspace.id}`, { method: "DELETE" });
    } catch (error) {
      toast.error((error as Error).message);
      return;
    }
    toast.success("Workspace deleted");
    router.push("/");
    router.refresh();
  }

  async function handleLeave() {
    try {
      await api(`workspaces/${workspace.id}/leave`, { method: "POST" });
    } catch (error) {
      toast.error((error as Error).message);
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div className="flex-1 space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold">Workspace settings</h1>
        <p className="text-sm text-muted-foreground">
          projectflow.app/{workspace.slug}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">General</CardTitle>
          <CardDescription>
            The workspace name is visible to all members.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRename} className="flex max-w-md items-end gap-2">
            <div className="flex-1 space-y-2">
              <Label htmlFor="workspace-name">Name</Label>
              <Input
                id="workspace-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!isAdmin}
                maxLength={100}
                required
              />
            </div>
            {isAdmin && (
              <Button
                type="submit"
                disabled={saving || !name.trim() || name === workspace.name}
              >
                {saving && <Loader2 className="animate-spin" />}
                Save
              </Button>
            )}
          </form>
        </CardContent>
      </Card>

      <ProjectAccessCard />
      {isAdmin && <WorkflowCard />}
      <LabelsCard />
      <ApiKeysCard />
      <McpCard />
      {isAdmin && <SlackCard />}
      {isAdmin && <WebhooksCard />}
      {isAdmin && <AutomationsCard />}
      {isInstanceAdmin && <ServerAdminCard />}

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-base text-destructive">
            Danger zone
          </CardTitle>
          <CardDescription>
            {isOwner
              ? "Deleting a workspace removes all projects, issues and comments."
              : "You can leave this workspace at any time."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive">
                {isOwner ? "Delete workspace" : "Leave workspace"}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {isOwner
                    ? `Delete “${workspace.name}”?`
                    : `Leave “${workspace.name}”?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {isOwner
                    ? "This permanently deletes every project, issue and comment in the workspace. This cannot be undone."
                    : "You'll lose access until someone invites you again."}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-white hover:bg-destructive/90"
                  onClick={isOwner ? handleDelete : handleLeave}
                >
                  {isOwner ? "Delete" : "Leave"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
    </div>
  );
}
