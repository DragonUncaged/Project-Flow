"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import {
  BarChart3,
  Home,
  Keyboard,
  Layers,
  Moon,
  Settings,
  SquarePen,
  Sun,
  Users,
} from "lucide-react";

import { StatusIcon } from "@/components/issues/field-icons";
import { useCanWrite, useWorkspace } from "@/components/workspace-context";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import type { Issue } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/client";
import { issueKey } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

type SearchResult = Pick<Issue, "id" | "title" | "number" | "status"> & {
  project: { key: string; workspace_id: string } | null;
};

export function CommandPalette() {
  const router = useRouter();
  const { workspace, projects } = useWorkspace();
  const canWrite = useCanWrite();
  const { setTheme, resolvedTheme } = useTheme();

  const open = useUiStore((s) => s.paletteOpen);
  const setOpen = useUiStore((s) => s.setPaletteOpen);
  const openCreateIssue = useUiStore((s) => s.openCreateIssue);
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);
  const setShortcutsHelpOpen = useUiStore((s) => s.setShortcutsHelpOpen);

  const [search, setSearch] = useState("");
  const supabase = useMemo(() => createClient(), []);

  // Cross-workspace issue search, powered by the trigram index.
  const { data: issueResults } = useQuery({
    enabled: open && search.trim().length >= 2,
    queryKey: ["issue-search", workspace.id, search],
    queryFn: async (): Promise<SearchResult[]> => {
      const { data, error } = await supabase
        .from("issues")
        .select("id, title, number, status, project:projects!inner(key, workspace_id)")
        .eq("project.workspace_id", workspace.id)
        .ilike("title", `%${search.trim()}%`)
        .limit(8);
      if (error) throw error;
      return data as unknown as SearchResult[];
    },
    staleTime: 5_000,
  });

  const base = `/${workspace.slug}`;

  function run(action: () => void) {
    setOpen(false);
    setSearch("");
    action();
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
      title="Command palette"
      description="Search issues, jump to pages, run actions"
    >
      <CommandInput
        placeholder="Type a command or search issues…"
        value={search}
        onValueChange={setSearch}
      />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>

        {issueResults && issueResults.length > 0 && (
          <>
            <CommandGroup heading="Issues">
              {issueResults.map((issue) => (
                <CommandItem
                  key={issue.id}
                  // Include the title so cmdk's text filter matches the query;
                  // the id keeps the value unique across same-titled issues.
                  value={`${issue.title} ${issue.id}`}
                  onSelect={() => run(() => setSelectedIssueId(issue.id))}
                >
                  <StatusIcon status={issue.status} />
                  <span className="font-mono text-xs text-muted-foreground">
                    {issue.project ? issueKey(issue.project.key, issue.number) : ""}
                  </span>
                  <span className="truncate">{issue.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        {canWrite && (
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => run(() => openCreateIssue())}>
              <SquarePen /> New issue
              <kbd className="ml-auto font-mono text-xs text-muted-foreground">
                C
              </kbd>
            </CommandItem>
            <CommandItem
              onSelect={() => run(() => router.push(`${base}/projects?new=1`))}
            >
              <Layers /> New project
            </CommandItem>
          </CommandGroup>
        )}

        <CommandGroup heading="Go to">
          <CommandItem onSelect={() => run(() => router.push(base))}>
            <Home /> Dashboard
            <kbd className="ml-auto font-mono text-xs text-muted-foreground">
              G D
            </kbd>
          </CommandItem>
          <CommandItem onSelect={() => run(() => router.push(`${base}/projects`))}>
            <Layers /> Projects
            <kbd className="ml-auto font-mono text-xs text-muted-foreground">
              G P
            </kbd>
          </CommandItem>
          <CommandItem
            onSelect={() => run(() => router.push(`${base}/analytics`))}
          >
            <BarChart3 /> Analytics
            <kbd className="ml-auto font-mono text-xs text-muted-foreground">
              G A
            </kbd>
          </CommandItem>
          <CommandItem onSelect={() => run(() => router.push(`${base}/members`))}>
            <Users /> Members
          </CommandItem>
          <CommandItem
            onSelect={() => run(() => router.push(`${base}/settings`))}
          >
            <Settings /> Settings
          </CommandItem>
        </CommandGroup>

        {projects.length > 0 && (
          <CommandGroup heading="Projects">
            {projects.map((project) => (
              <CommandItem
                key={project.id}
                value={`project-${project.key}-${project.name}`}
                onSelect={() =>
                  run(() => router.push(`${base}/projects/${project.key}/board`))
                }
              >
                <span className="flex size-4 items-center justify-center rounded bg-primary/15 text-[9px] font-bold text-primary">
                  {project.key.slice(0, 2)}
                </span>
                {project.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        <CommandGroup heading="Preferences">
          <CommandItem
            onSelect={() =>
              run(() => setTheme(resolvedTheme === "dark" ? "light" : "dark"))
            }
          >
            {resolvedTheme === "dark" ? <Sun /> : <Moon />}
            Toggle theme
          </CommandItem>
          <CommandItem onSelect={() => run(() => setShortcutsHelpOpen(true))}>
            <Keyboard /> Keyboard shortcuts
            <kbd className="ml-auto font-mono text-xs text-muted-foreground">
              ?
            </kbd>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
