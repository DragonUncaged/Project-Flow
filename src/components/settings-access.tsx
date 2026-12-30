"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Tag, Trash2, UserMinus, Users } from "lucide-react";
import { toast } from "sonner";

import {
  useCanWrite,
  useIsAdmin,
  useWorkspace,
} from "@/components/workspace-context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/lib/api";
import type { Profile } from "@/lib/database.types";
import { initials } from "@/lib/utils";

const LABEL_COLORS = [
  "#EF4444",
  "#F97316",
  "#F59E0B",
  "#10B981",
  "#14B8A6",
  "#3B82F6",
  "#6366F1",
  "#8B5CF6",
  "#EC4899",
  "#9A9A96",
];

async function run(
  action: () => Promise<unknown>,
  after: () => void,
  done?: string,
) {
  try {
    await action();
    if (done) toast.success(done);
    after();
  } catch (error) {
    toast.error((error as Error).message);
  }
}

/**
 * Who can see each project. Workspace admins manage every project; a project's
 * lead manages their own. A private project is visible only to its members.
 */
export function ProjectAccessCard() {
  const { projects, members, profile } = useWorkspace();
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const queryClient = useQueryClient();
  const manageable = projects.filter(
    (p) => isAdmin || p.lead_id === profile.id,
  );
  const [projectId, setProjectId] = useState(manageable[0]?.id ?? "");
  const [adding, setAdding] = useState("");
  const project = manageable.find((p) => p.id === projectId);

  const projectMembers = useQuery({
    queryKey: ["project-members", projectId],
    queryFn: () =>
      api<(Profile & { added_at: string })[]>(`projects/${projectId}/members`),
    enabled: Boolean(projectId),
  });

  if (manageable.length === 0 || !project) return null;
  const isPrivate = project.visibility === "private";
  const inProject = new Set((projectMembers.data ?? []).map((m) => m.id));
  const candidates = members.filter((m) => !inProject.has(m.user_id));
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["project-members", projectId] });
    router.refresh();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Users className="size-4" /> Project access
        </CardTitle>
        <CardDescription>
          Make a project private to keep it to the people you add. Workspace
          owners and admins can always see every project.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Select value={projectId} onValueChange={setProjectId}>
          <SelectTrigger className="w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {manageable.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name} ({p.key})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox
            checked={isPrivate}
            onCheckedChange={(v) =>
              run(
                () =>
                  api(`projects/${projectId}`, {
                    method: "PATCH",
                    body: { visibility: v === true ? "private" : "workspace" },
                  }),
                refresh,
                v === true
                  ? `${project.key} is now private`
                  : `${project.key} is open to the workspace`,
              )
            }
            className="mt-0.5"
          />
          <span>
            <span className="flex items-center gap-1.5 font-medium">
              <Lock className="size-3.5" /> Private project
            </span>
            <span className="block text-muted-foreground">
              {isPrivate
                ? "Only the members below, and workspace admins, can see it."
                : "Everyone in the workspace can see it."}
            </span>
          </span>
        </label>

        {isPrivate && (
          <div className="space-y-2">
            <ul className="divide-y rounded-md border">
              {(projectMembers.data ?? []).map((m) => (
                <li
                  key={m.id}
                  className="flex items-center gap-2.5 px-3 py-2 text-sm"
                >
                  <Avatar className="size-6">
                    {m.avatar_url && <AvatarImage src={m.avatar_url} alt="" />}
                    <AvatarFallback className="text-[10px]">
                      {initials(m.full_name || m.email)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="truncate">{m.full_name || m.email}</span>
                  <span className="truncate text-muted-foreground">
                    {m.email}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto size-7"
                    aria-label={`Remove ${m.full_name || m.email}`}
                    onClick={() =>
                      run(
                        () =>
                          api(`projects/${projectId}/members/${m.id}`, {
                            method: "DELETE",
                          }),
                        refresh,
                      )
                    }
                  >
                    <UserMinus className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
            {candidates.length > 0 && (
              <div className="flex gap-2">
                <Select value={adding} onValueChange={setAdding}>
                  <SelectTrigger className="w-60">
                    <SelectValue placeholder="Add a workspace member" />
                  </SelectTrigger>
                  <SelectContent>
                    {candidates.map((m) => (
                      <SelectItem key={m.user_id} value={m.user_id}>
                        {m.profile?.full_name || m.profile?.email || "Member"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  disabled={!adding}
                  onClick={() =>
                    run(
                      () =>
                        api(`projects/${projectId}/members`, {
                          body: { user_id: adding },
                        }),
                      () => {
                        setAdding("");
                        refresh();
                      },
                    )
                  }
                >
                  Add
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Workspace labels: names and colours. Anyone can add one; admins rename, recolour and delete. */
export function LabelsCard() {
  const { workspace, labels } = useWorkspace();
  const isAdmin = useIsAdmin();
  const canWrite = useCanWrite();
  const router = useRouter();
  const [name, setName] = useState("");
  const [color, setColor] = useState(LABEL_COLORS[5]);
  const refresh = () => router.refresh();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Tag className="size-4" /> Labels
        </CardTitle>
        <CardDescription>
          Labels are shared by every project in the workspace. Renaming one
          renames it on every issue; deleting one takes it off every issue.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {labels.length === 0 ? (
          <p className="text-sm text-muted-foreground">No labels yet.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {labels.map((label) => (
              <li
                key={label.id}
                className="flex items-center gap-2 px-3 py-1.5 text-sm"
              >
                {isAdmin ? (
                  <input
                    type="color"
                    aria-label={`Colour of ${label.name}`}
                    defaultValue={label.color}
                    className="size-6 cursor-pointer rounded border-0 bg-transparent p-0"
                    onBlur={(e) => {
                      if (
                        e.target.value.toUpperCase() !==
                        label.color.toUpperCase()
                      ) {
                        run(
                          () =>
                            api(`labels/${label.id}`, {
                              method: "PATCH",
                              body: { color: e.target.value },
                            }),
                          refresh,
                        );
                      }
                    }}
                  />
                ) : (
                  <span
                    className="size-3 rounded-full"
                    style={{ backgroundColor: label.color }}
                  />
                )}
                {isAdmin ? (
                  <Input
                    defaultValue={label.name}
                    aria-label="Label name"
                    className="h-8 max-w-56"
                    onBlur={(e) => {
                      const next = e.target.value.trim().toLowerCase();
                      if (next && next !== label.name) {
                        run(
                          () =>
                            api(`labels/${label.id}`, {
                              method: "PATCH",
                              body: { name: next },
                            }),
                          refresh,
                          "Label renamed",
                        );
                      }
                    }}
                  />
                ) : (
                  <span>{label.name}</span>
                )}
                {isAdmin && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto size-7"
                    aria-label={`Delete ${label.name}`}
                    onClick={() => {
                      if (
                        !window.confirm(
                          `Delete "${label.name}" and take it off every issue?`,
                        )
                      )
                        return;
                      run(
                        () => api(`labels/${label.id}`, { method: "DELETE" }),
                        refresh,
                        "Label deleted",
                      );
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canWrite && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              run(
                () =>
                  api(`workspaces/${workspace.id}/labels`, {
                    body: { name: name.trim(), color },
                  }),
                () => {
                  setName("");
                  refresh();
                },
              );
            }}
          >
            <div className="flex gap-1">
              {LABEL_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  aria-pressed={c === color}
                  onClick={() => setColor(c)}
                  className="size-5 rounded-full ring-offset-2 ring-offset-background aria-pressed:ring-2 aria-pressed:ring-ring"
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="New label"
              maxLength={40}
              className="h-8 max-w-48"
            />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={!name.trim()}
            >
              Add label
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
