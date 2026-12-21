"use client";

import { useMemo, useState } from "react";

import { IssuesTable } from "@/components/issues/issues-table";
import { useWorkspace } from "@/components/workspace-context";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceIssues } from "@/hooks/use-issues";
import { useLiveInvalidate } from "@/hooks/use-live";
import { cn } from "@/lib/utils";

type Tab = "assigned" | "created";

export default function MyIssuesPage() {
  const { workspace, profile, projects } = useWorkspace();
  const { data: issues, isLoading } = useWorkspaceIssues(workspace.id);
  useLiveInvalidate(`workspace:${workspace.id}`, ["workspace-issues", workspace.id]);
  const [tab, setTab] = useState<Tab>("assigned");
  const [showDone, setShowDone] = useState(false);

  const groups = useMemo(() => {
    const mine = (issues ?? []).filter(
      (i) =>
        (tab === "assigned" ? i.assignee_id === profile.id : i.reporter_id === profile.id) &&
        (showDone || i.status !== "done"),
    );
    return projects
      .map((project) => ({ project, issues: mine.filter((i) => i.project_id === project.id) }))
      .filter((g) => g.issues.length > 0);
  }, [issues, tab, showDone, profile.id, projects]);

  return (
    <div className="flex-1 space-y-6 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">My issues</h1>
        <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5">
          {(["assigned", "created"] as Tab[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                "rounded-md px-2.5 py-1 text-sm font-medium text-muted-foreground",
                tab === value && "bg-background text-foreground shadow-sm",
              )}
            >
              {value === "assigned" ? "Assigned to me" : "Created by me"}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          Show done
        </label>
      </div>

      {isLoading && <Skeleton className="h-40 w-full" />}
      {!isLoading && groups.length === 0 && (
        <p className="py-16 text-center text-sm text-muted-foreground">No issues here.</p>
      )}
      {groups.map(({ project, issues: list }) => (
        <section key={project.id} className="space-y-2">
          <h2 className="text-sm font-medium text-muted-foreground">{project.name}</h2>
          <div className="rounded-lg border">
            <IssuesTable issues={list} projectKey={project.key} />
          </div>
        </section>
      ))}
    </div>
  );
}
