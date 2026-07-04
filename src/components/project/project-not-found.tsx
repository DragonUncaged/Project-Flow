"use client";

import Link from "next/link";

import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";

export function ProjectNotFound() {
  const { workspace } = useWorkspace();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-12 text-center">
      <p className="text-lg font-semibold">Project not found</p>
      <p className="text-sm text-muted-foreground">
        It may have been archived or deleted.
      </p>
      <Button asChild variant="outline" size="sm">
        <Link href={`/${workspace.slug}/projects`}>Back to projects</Link>
      </Button>
    </div>
  );
}
