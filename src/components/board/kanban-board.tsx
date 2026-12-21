"use client";

import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { Plus } from "lucide-react";

import { IssueCard } from "@/components/board/issue-card";
import { StatusIcon } from "@/components/issues/field-icons";
import { useCanWrite, useProjectStatuses } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useIssues,
  useIssuesRealtime,
  useUpdateIssue,
} from "@/hooks/use-issues";
import type {
  IssueStatus,
  IssueWithRelations,
} from "@/lib/database.types";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

const ARROW_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
]);

/**
 * Keyboard drag for the board: Left/Right jump between columns, Up/Down nudge
 * within a column. Columns are the droppable rects; we aim the cursor at the
 * center of the target so dnd-kit's collision detection resolves it.
 */
const boardCoordinateGetter: KeyboardCoordinateGetter = (
  event,
  { context: { collisionRect, droppableContainers } },
) => {
  if (!collisionRect || !ARROW_KEYS.has(event.key)) return;
  event.preventDefault();

  // Column droppables, left to right.
  const columns = droppableContainers
    .toArray()
    .filter((c) => c.rect.current)
    .sort((a, b) => a.rect.current!.left - b.rect.current!.left);
  if (columns.length === 0) return;

  const current = { x: collisionRect.left, y: collisionRect.top };

  if (event.key === "ArrowUp") return { ...current, y: current.y - 60 };
  if (event.key === "ArrowDown") return { ...current, y: current.y + 60 };

  const centerX = collisionRect.left + collisionRect.width / 2;
  const currentIndex = columns.reduce(
    (closest, col, index) =>
      Math.abs(col.rect.current!.left + col.rect.current!.width / 2 - centerX) <
      Math.abs(
        columns[closest].rect.current!.left +
          columns[closest].rect.current!.width / 2 -
          centerX,
      )
        ? index
        : closest,
    0,
  );

  const nextIndex =
    event.key === "ArrowRight"
      ? Math.min(currentIndex + 1, columns.length - 1)
      : Math.max(currentIndex - 1, 0);

  const target = columns[nextIndex].rect.current!;
  return { x: target.left + target.width / 2, y: current.y };
};

function DraggableCard({
  issue,
  projectKey,
  disabled,
}: {
  issue: IssueWithRelations;
  projectKey: string;
  disabled: boolean;
}) {
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: issue.id,
    disabled,
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={cn(isDragging && "opacity-40")}
    >
      <IssueCard
        issue={issue}
        projectKey={projectKey}
        onClick={() => setSelectedIssueId(issue.id)}
      />
    </div>
  );
}

function BoardColumn({
  status,
  label,
  issues,
  projectKey,
  projectId,
  canWrite,
}: {
  status: IssueStatus;
  label: string;
  issues: IssueWithRelations[];
  projectKey: string;
  projectId: string;
  canWrite: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const openCreateIssue = useUiStore((s) => s.openCreateIssue);

  return (
    <div className="flex w-72 shrink-0 flex-col">
      <div className="mb-2 flex items-center gap-2 px-1">
        <StatusIcon status={status} />
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{issues.length}</span>
        {canWrite && (
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto size-6 text-muted-foreground"
            aria-label={`Add issue to ${label}`}
            onClick={() => openCreateIssue(projectId)}
          >
            <Plus className="size-3.5" />
          </Button>
        )}
      </div>
      <div
        ref={setNodeRef}
        className={cn(
          "flex min-h-32 flex-1 flex-col gap-2 rounded-lg bg-muted/50 p-2 transition-colors",
          isOver && "bg-primary/10 ring-2 ring-primary/30",
        )}
      >
        {issues.map((issue) => (
          <DraggableCard
            key={issue.id}
            issue={issue}
            projectKey={projectKey}
            disabled={!canWrite}
          />
        ))}
        {issues.length === 0 && (
          <p className="py-6 text-center text-xs text-muted-foreground">
            No issues
          </p>
        )}
      </div>
    </div>
  );
}

export function KanbanBoard({
  projectId,
  projectKey,
}: {
  projectId: string;
  projectKey: string;
}) {
  const { data: issues, isLoading } = useIssues(projectId);
  useIssuesRealtime(projectId);
  const updateIssue = useUpdateIssue(projectId);
  const canWrite = useCanWrite();
  const statuses = useProjectStatuses(projectId);
  const [activeIssue, setActiveIssue] = useState<IssueWithRelations | null>(
    null,
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardCoordinateGetter }),
  );

  const byStatus = useMemo(() => {
    const groups = new Map<IssueStatus, IssueWithRelations[]>(
      statuses.map((s) => [s.value, []]),
    );
    for (const issue of issues ?? []) {
      groups.get(issue.status)?.push(issue);
    }
    return groups;
  }, [issues, statuses]);

  function handleDragStart(event: DragStartEvent) {
    setActiveIssue(issues?.find((i) => i.id === event.active.id) ?? null);
  }

  function handleDragEnd(event: DragEndEvent) {
    const issue = activeIssue;
    setActiveIssue(null);
    if (!issue || !event.over) return;

    const newStatus = event.over.id as IssueStatus;
    if (newStatus === issue.status) return;

    // Place the card at the top of its new column.
    const columnIssues = byStatus.get(newStatus) ?? [];
    const minSort = columnIssues.length
      ? Math.min(...columnIssues.map((i) => i.sort_order))
      : 0;

    updateIssue.mutate({
      id: issue.id,
      status: newStatus,
      sort_order: minSort - 1000,
    });
  }

  if (isLoading) {
    return (
      <div className="flex gap-4 overflow-x-auto p-4">
        {statuses.map((status) => (
          <div key={status.value} className="w-72 shrink-0 space-y-2">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveIssue(null)}
    >
      <div className="flex flex-1 gap-4 overflow-x-auto p-4">
        {statuses.map((status) => (
          <BoardColumn
            key={status.value}
            status={status.value}
            label={status.label}
            issues={byStatus.get(status.value) ?? []}
            projectKey={projectKey}
            projectId={projectId}
            canWrite={canWrite}
          />
        ))}
      </div>
      <DragOverlay>
        {activeIssue && (
          <IssueCard issue={activeIssue} projectKey={projectKey} dragging />
        )}
      </DragOverlay>
    </DndContext>
  );
}
