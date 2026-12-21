"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Kanban, List, Plus } from "lucide-react";

import { useCanWrite, useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import type { Project } from "@/lib/database.types";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

export function ProjectHeader({ project }: { project: Project }) {
  const { workspace } = useWorkspace();
  const canWrite = useCanWrite();
  const pathname = usePathname();
  const openCreateIssue = useUiStore((s) => s.openCreateIssue);

  const base = `/${workspace.slug}/projects/${project.key}`;
  const views = [
    { href: `${base}/board`, label: "Board", icon: Kanban },
    { href: `${base}/list`, label: "List", icon: List },
    { href: `${base}/calendar`, label: "Calendar", icon: CalendarDays },
  ];

  return (
    <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex size-6 items-center justify-center rounded bg-primary/15 text-[10px] font-bold text-primary">
          {project.key.slice(0, 2)}
        </span>
        <h1 className="truncate text-base font-semibold">{project.name}</h1>
        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
          {project.key}
        </span>
      </div>

      <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5">
        {views.map((view) => (
          <Link
            key={view.href}
            href={view.href}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium text-muted-foreground transition-colors",
              pathname === view.href
                ? "bg-background text-foreground shadow-sm"
                : "hover:text-foreground",
            )}
          >
            <view.icon className="size-3.5" />
            {view.label}
          </Link>
        ))}
      </div>

      {canWrite && (
        <Button
          size="sm"
          className="ml-auto"
          onClick={() => openCreateIssue(project.id)}
        >
          <Plus />
          New issue
        </Button>
      )}
    </div>
  );
}
