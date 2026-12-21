"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import { PriorityIcon, StatusIcon } from "@/components/issues/field-icons";
import { useAllStatuses, useStatusLookup } from "@/components/workspace-context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PRIORITIES } from "@/lib/constants";
import type { IssueWithRelations } from "@/lib/database.types";
import { cn, initials, isOverdue, issueKey } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

type SortColumn =
  | "number"
  | "title"
  | "status"
  | "priority"
  | "due_date"
  | "story_points"
  | "created_at";

interface Sort {
  column: SortColumn;
  direction: "asc" | "desc";
}

const priorityRank = new Map(PRIORITIES.map((p, i) => [p.value, i]));

function compare(
  a: IssueWithRelations,
  b: IssueWithRelations,
  sort: Sort,
  statusRank: Map<string, number>,
) {
  const dir = sort.direction === "asc" ? 1 : -1;
  switch (sort.column) {
    case "number":
      return (a.number - b.number) * dir;
    case "title":
      return a.title.localeCompare(b.title) * dir;
    case "status":
      return (
        ((statusRank.get(a.status) ?? 0) - (statusRank.get(b.status) ?? 0)) *
        dir
      );
    case "priority":
      return (
        ((priorityRank.get(a.priority) ?? 0) -
          (priorityRank.get(b.priority) ?? 0)) *
        dir
      );
    case "due_date": {
      const aDue = a.due_date ?? "9999-12-31";
      const bDue = b.due_date ?? "9999-12-31";
      return aDue.localeCompare(bDue) * dir;
    }
    case "story_points":
      return ((a.story_points ?? -1) - (b.story_points ?? -1)) * dir;
    case "created_at":
      return a.created_at.localeCompare(b.created_at) * dir;
  }
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable
  );
}

function SortHeader({
  column,
  sort,
  onToggle,
  children,
  className,
}: {
  column: SortColumn;
  sort: Sort;
  onToggle: (column: SortColumn) => void;
  children: React.ReactNode;
  className?: string;
}) {
  const active = sort.column === column;
  const Icon = active
    ? sort.direction === "asc"
      ? ArrowUp
      : ArrowDown
    : ArrowUpDown;
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onToggle(column)}
        className={cn(
          "flex items-center gap-1 hover:text-foreground",
          active && "text-foreground",
        )}
      >
        {children}
        <Icon className="size-3" />
      </button>
    </TableHead>
  );
}

export function IssuesTable({
  issues,
  projectKey,
}: {
  issues: IssueWithRelations[];
  projectKey: string;
}) {
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);
  const statusLabel = useStatusLookup();
  const allStatuses = useAllStatuses();
  const statusRank = useMemo(() => {
    // Sort by category first (backlog → canceled), then workflow order.
    const order = ["backlog", "unstarted", "started", "completed", "canceled"];
    return new Map(
      allStatuses.map((s, i) => [s.value, order.indexOf(s.category) * 1000 + i]),
    );
  }, [allStatuses]);
  const [sort, setSort] = useState<Sort>({
    column: "number",
    direction: "desc",
  });
  const [rawHighlighted, setHighlighted] = useState(0);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const sorted = useMemo(
    () => [...issues].sort((a, b) => compare(a, b, sort, statusRank)),
    [issues, sort, statusRank],
  );

  // Clamp during render so the highlight survives filtering without an effect.
  const highlighted = Math.min(rawHighlighted, Math.max(sorted.length - 1, 0));

  // j/k keyboard navigation with Enter/o to open.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
        )
      )
        return;
      if (sorted.length === 0) return;

      const key = event.key.toLowerCase();
      if (key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        setHighlighted((i) => {
          const next = Math.min(i + 1, sorted.length - 1);
          rowRefs.current[next]?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        setHighlighted((i) => {
          const next = Math.max(i - 1, 0);
          rowRefs.current[next]?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (key === "o" || event.key === "Enter") {
        const issue = sorted[highlighted];
        if (issue) {
          event.preventDefault();
          setSelectedIssueId(issue.id);
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sorted, highlighted, setSelectedIssueId]);

  function toggleSort(column: SortColumn) {
    setSort((current) =>
      current.column === column
        ? {
            column,
            direction: current.direction === "asc" ? "desc" : "asc",
          }
        : { column, direction: "asc" },
    );
  }

  if (issues.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-12 text-center">
        <p className="text-sm font-medium">No issues match</p>
        <p className="text-sm text-muted-foreground">
          Adjust the filters or create a new issue.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-background">
          <TableRow>
            <SortHeader column="number" sort={sort} onToggle={toggleSort} className="w-24">
              Key
            </SortHeader>
            <SortHeader column="title" sort={sort} onToggle={toggleSort}>Title</SortHeader>
            <SortHeader column="status" sort={sort} onToggle={toggleSort} className="w-32">
              Status
            </SortHeader>
            <SortHeader column="priority" sort={sort} onToggle={toggleSort} className="w-28">
              Priority
            </SortHeader>
            <TableHead className="w-32">Assignee</TableHead>
            <SortHeader column="due_date" sort={sort} onToggle={toggleSort} className="w-28">
              Due
            </SortHeader>
            <SortHeader column="story_points" sort={sort} onToggle={toggleSort} className="w-16">
              Pts
            </SortHeader>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((issue, index) => (
            <TableRow
              key={issue.id}
              ref={(el) => {
                rowRefs.current[index] = el;
              }}
              onClick={() => setSelectedIssueId(issue.id)}
              onMouseEnter={() => setHighlighted(index)}
              className={cn(
                "cursor-pointer",
                index === highlighted && "bg-muted/60",
              )}
            >
              <TableCell className="font-mono text-xs text-muted-foreground">
                {issueKey(projectKey, issue.number)}
              </TableCell>
              <TableCell className="max-w-md">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium">{issue.title}</span>
                  {issue.labels.slice(0, 2).map((label) => (
                    <Badge
                      key={label}
                      variant="secondary"
                      className="hidden px-1.5 py-0 text-[10px] lg:inline-flex"
                    >
                      {label}
                    </Badge>
                  ))}
                </span>
              </TableCell>
              <TableCell>
                <span className="flex items-center gap-1.5 text-sm">
                  <StatusIcon status={issue.status} />
                  <span className="hidden xl:inline">
                    {statusLabel(issue.status).label}
                  </span>
                </span>
              </TableCell>
              <TableCell>
                <span className="flex items-center gap-1.5 text-sm">
                  <PriorityIcon priority={issue.priority} />
                  <span className="hidden xl:inline">
                    {PRIORITIES.find((p) => p.value === issue.priority)?.label}
                  </span>
                </span>
              </TableCell>
              <TableCell>
                {issue.assignee ? (
                  <span className="flex items-center gap-1.5">
                    <Avatar className="size-5">
                      <AvatarImage
                        src={issue.assignee.avatar_url ?? undefined}
                      />
                      <AvatarFallback className="text-[8px]">
                        {initials(issue.assignee.full_name)}
                      </AvatarFallback>
                    </Avatar>
                    <span className="hidden truncate text-sm lg:inline">
                      {issue.assignee.full_name.split(" ")[0]}
                    </span>
                  </span>
                ) : (
                  <span className="text-sm text-muted-foreground">—</span>
                )}
              </TableCell>
              <TableCell
                className={cn(
                  "text-sm",
                  isOverdue(issue.due_date, issue.completed_at) &&
                    "font-medium text-destructive",
                )}
              >
                {issue.due_date
                  ? format(new Date(`${issue.due_date}T00:00:00`), "MMM d")
                  : "—"}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {issue.story_points ?? "—"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
