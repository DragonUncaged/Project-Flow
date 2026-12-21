"use client";

import { Suspense, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Bookmark, Trash2 } from "lucide-react";

import {
  applyFilters,
  EMPTY_FILTERS,
  IssueFilterBar,
  type IssueFilters,
} from "@/components/issues/issue-filters";
import { IssuesTable } from "@/components/issues/issues-table";
import { ProjectHeader } from "@/components/project/project-header";
import { ProjectNotFound } from "@/components/project/project-not-found";
import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useIssues, useIssuesRealtime } from "@/hooks/use-issues";
import { useDeleteView, useSaveView, useSavedViews } from "@/hooks/use-views";

export default function ListPage() {
  return (
    <Suspense>
      <ListContent />
    </Suspense>
  );
}

function ListContent() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { projects, workspace, profile } = useWorkspace();
  const project = projects.find((p) => p.key === projectKey);

  const { data: issues, isLoading } = useIssues(project?.id ?? "", {
    enabled: Boolean(project),
  });
  useIssuesRealtime(project?.id ?? "");

  const { data: views } = useSavedViews(workspace.id);
  const saveView = useSaveView(workspace.id);
  const deleteView = useDeleteView(workspace.id);
  const viewId = searchParams.get("view");
  const activeView = views?.find((v) => v.id === viewId) ?? null;

  const [filters, setFilters] = useState<IssueFilters>(EMPTY_FILTERS);
  const [loadedViewId, setLoadedViewId] = useState<string | null>(null);
  // Adjust-during-render: load a saved view's filters when it is opened.
  if (activeView && loadedViewId !== activeView.id) {
    setLoadedViewId(activeView.id);
    setFilters({ ...EMPTY_FILTERS, ...activeView.filters } as IssueFilters);
  }

  const [viewName, setViewName] = useState("");
  const [shared, setShared] = useState(false);

  const availableLabels = useMemo(
    () =>
      Array.from(new Set((issues ?? []).flatMap((i) => i.labels))).sort(),
    [issues],
  );

  const filtered = useMemo(
    () => applyFilters(issues ?? [], filters),
    [issues, filters],
  );

  if (!project) return <ProjectNotFound />;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <ProjectHeader project={project} />
      <div className="flex items-center gap-2 border-b pr-4 [&>div>div]:border-b-0">
        <div className="min-w-0 flex-1">
          <IssueFilterBar
            filters={filters}
            onChange={setFilters}
            availableLabels={availableLabels}
            projectId={project.id}
          />
        </div>
        {activeView && (
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            <Bookmark className="size-3.5" />
            {activeView.name}
            {(activeView.user_id === profile.id) && (
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label="Delete view"
                onClick={() =>
                  deleteView.mutate(activeView.id, {
                    onSuccess: () => router.replace(`/${workspace.slug}/projects/${project.key}/list`),
                  })
                }
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </span>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm">
              <Bookmark />
              Save view
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-3">
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!viewName.trim()) return;
                saveView.mutate(
                  { name: viewName.trim(), shared, filters: { ...filters, projectId: project.id } },
                  {
                    onSuccess: (view) => {
                      setViewName("");
                      router.replace(`/${workspace.slug}/projects/${project.key}/list?view=${view.id}`);
                    },
                  },
                );
              }}
            >
              <Input
                autoFocus
                placeholder="View name"
                value={viewName}
                maxLength={60}
                onChange={(e) => setViewName(e.target.value)}
              />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
                Share with the workspace
              </label>
              <Button type="submit" size="sm" className="w-full" disabled={!viewName.trim()}>
                Save current filters
              </Button>
            </form>
          </PopoverContent>
        </Popover>
      </div>
      {isLoading ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : (
        <IssuesTable issues={filtered} projectKey={project.key} />
      )}
    </div>
  );
}
