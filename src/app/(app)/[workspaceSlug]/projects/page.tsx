"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Layers, Loader2, Lock, Plus } from "lucide-react";
import { toast } from "sonner";

import { useCanWrite, useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { suggestProjectKey } from "@/lib/utils";

function ProjectsContent() {
  const { workspace, projects } = useWorkspace();
  const canWrite = useCanWrite();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [manualOpen, setManualOpen] = useState(false);
  const [name, setName] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [keyTouched, setKeyTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [creating, setCreating] = useState(false);

  // ?new=1 (from the sidebar/palette) opens the dialog; closing strips it.
  const openedByQuery = searchParams.get("new") === "1" && canWrite;
  const dialogOpen = manualOpen || openedByQuery;

  function setDialogOpen(open: boolean) {
    setManualOpen(open);
    if (!open && openedByQuery) {
      router.replace(`/${workspace.slug}/projects`);
    }
  }

  // Suggested from the name until the user edits it by hand.
  const key = keyTouched ? keyInput : suggestProjectKey(name);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    setCreating(true);

    const cleanKey = key.trim().toUpperCase();

    let error: Error | null = null;
    try {
      await api(`workspaces/${workspace.id}/projects`, {
        body: {
          name: name.trim(),
          key: cleanKey,
          description: description.trim() || null,
          visibility: isPrivate ? "private" : "workspace",
        },
      });
    } catch (e) {
      error = e as Error;
    }

    if (error) {
      toast.error(error.message);
      setCreating(false);
      return;
    }

    toast.success(`Project ${cleanKey} created`);
    setDialogOpen(false);
    setName("");
    setKeyInput("");
    setKeyTouched(false);
    setDescription("");
    setIsPrivate(false);
    setCreating(false);
    router.refresh();
  }

  return (
    <div className="flex-1 p-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Projects</h1>
          <p className="text-sm text-muted-foreground">
            {projects.length} active project{projects.length === 1 ? "" : "s"}
          </p>
        </div>
        {canWrite && (
          <Button onClick={() => setDialogOpen(true)}>
            <Plus />
            New project
          </Button>
        )}
      </div>

      {projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-16 text-center">
          <Layers className="size-10 text-muted-foreground/50" />
          <p className="font-medium">No projects yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Projects hold your issues, boards and sprints. Create the first
            one to get going.
          </p>
          {canWrite && (
            <Button onClick={() => setDialogOpen(true)}>
              <Plus />
              Create project
            </Button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <Link
              key={project.id}
              href={`/${workspace.slug}/projects/${project.key}/board`}
            >
              <Card className="h-full transition-shadow hover:shadow-md">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <span className="flex size-7 items-center justify-center rounded-md bg-primary/15 text-xs font-bold text-primary">
                      {project.key.slice(0, 2)}
                    </span>
                    <span className="truncate">{project.name}</span>
                    {project.visibility === "private" && (
                      <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Private project" />
                    )}
                    <span className="ml-auto font-mono text-xs font-normal text-muted-foreground">
                      {project.key}
                    </span>
                  </CardTitle>
                  {project.description && (
                    <CardDescription className="line-clamp-2">
                      {project.description}
                    </CardDescription>
                  )}
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              Issues in this project will be numbered {key || "KEY"}-1,{" "}
              {key || "KEY"}-2, …
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="project-name">Name</Label>
              <Input
                id="project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Website Redesign"
                maxLength={100}
                required
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="project-key">Key</Label>
              <Input
                id="project-key"
                value={key}
                onChange={(e) => {
                  setKeyTouched(true);
                  setKeyInput(e.target.value.toUpperCase());
                }}
                placeholder="WEB"
                maxLength={10}
                pattern="[A-Z][A-Z0-9]{1,9}"
                title="2–10 characters: letters and digits, starting with a letter"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="project-description">
                Description{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </Label>
              <Textarea
                id="project-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is this project about?"
                className="min-h-16"
              />
            </div>
            <label className="flex items-start gap-2.5 text-sm">
              <Checkbox
                checked={isPrivate}
                onCheckedChange={(v) => setIsPrivate(v === true)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Private project</span>
                <span className="block text-muted-foreground">
                  Only people you add, and workspace admins, can see it.
                </span>
              </span>
            </label>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating || !name.trim() || !key}>
                {creating && <Loader2 className="animate-spin" />}
                Create project
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <Suspense>
      <ProjectsContent />
    </Suspense>
  );
}
