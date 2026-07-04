"use client";

import { useParams } from "next/navigation";

import { KanbanBoard } from "@/components/board/kanban-board";
import { ProjectHeader } from "@/components/project/project-header";
import { ProjectNotFound } from "@/components/project/project-not-found";
import { useWorkspace } from "@/components/workspace-context";

export default function BoardPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { projects } = useWorkspace();

  const project = projects.find((p) => p.key === projectKey);
  if (!project) return <ProjectNotFound />;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <ProjectHeader project={project} />
      <KanbanBoard projectId={project.id} projectKey={project.key} />
    </div>
  );
}
