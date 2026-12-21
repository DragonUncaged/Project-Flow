"use client";

import { format } from "date-fns";
import { CalendarDays } from "lucide-react";

import { PriorityIcon } from "@/components/issues/field-icons";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { IssueWithRelations } from "@/lib/database.types";
import { cn, initials, isOverdue, issueKey } from "@/lib/utils";

export function IssueCard({
  issue,
  projectKey,
  onClick,
  dragging,
}: {
  issue: IssueWithRelations;
  projectKey: string;
  onClick?: () => void;
  dragging?: boolean;
}) {
  const overdue = isOverdue(issue.due_date, issue.completed_at);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" && onClick) onClick();
      }}
      className={cn(
        "group cursor-pointer space-y-2 rounded-lg border bg-card p-3 shadow-sm transition-all hover:shadow-md",
        dragging && "rotate-2 shadow-lg ring-2 ring-primary/40",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-mono text-xs text-muted-foreground">
          {issueKey(projectKey, issue.number)}
        </span>
        {issue.assignee && (
          <Avatar className="size-5">
            <AvatarImage src={issue.assignee.avatar_url ?? undefined} />
            <AvatarFallback className="text-[8px]">
              {initials(issue.assignee.full_name)}
            </AvatarFallback>
          </Avatar>
        )}
      </div>

      <p className="line-clamp-3 text-sm font-medium leading-snug">
        {issue.title}
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <PriorityIcon priority={issue.priority} className="size-3.5" />
        {issue.story_points !== null && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {issue.story_points} pts
          </span>
        )}
        {issue.due_date && (
          <span
            className={cn(
              "flex items-center gap-1 text-[10px]",
              overdue ? "font-medium text-destructive" : "text-muted-foreground",
            )}
          >
            <CalendarDays className="size-3" />
            {format(new Date(`${issue.due_date}T00:00:00`), "MMM d")}
          </span>
        )}
        {issue.labels.slice(0, 2).map((label) => (
          <Badge
            key={label}
            variant="secondary"
            className="px-1.5 py-0 text-[10px]"
          >
            {label}
          </Badge>
        ))}
        {issue.labels.length > 2 && (
          <span className="text-[10px] text-muted-foreground">
            +{issue.labels.length - 2}
          </span>
        )}
      </div>
    </div>
  );
}
