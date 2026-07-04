"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";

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
import { Skeleton } from "@/components/ui/skeleton";
import { useIssues, useIssuesRealtime } from "@/hooks/use-issues";

export default function ListPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { projects } = useWorkspace();
  const project = projects.find((p) => p.key === projectKey);

  const { data: issues, isLoading } = useIssues(project?.id ?? "", {
    enabled: Boolean(project),
  });
  useIssuesRealtime(project?.id ?? "");

  const [filters, setFilters] = useState<IssueFilters>(EMPTY_FILTERS);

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
      <IssueFilterBar
        filters={filters}
        onChange={setFilters}
        availableLabels={availableLabels}
      />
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
