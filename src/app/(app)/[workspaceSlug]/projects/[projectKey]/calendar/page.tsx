"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { PriorityIcon } from "@/components/issues/field-icons";
import { ProjectHeader } from "@/components/project/project-header";
import { ProjectNotFound } from "@/components/project/project-not-found";
import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { useIssues, useIssuesRealtime } from "@/hooks/use-issues";
import { cn, issueKey } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

/** Month grid of issues by due date. */
export default function CalendarPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { projects } = useWorkspace();
  const project = projects.find((p) => p.key === projectKey);
  const { data: issues } = useIssues(project?.id ?? "", { enabled: Boolean(project) });
  useIssuesRealtime(project?.id ?? "");
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);
  const [month, setMonth] = useState(() => startOfMonth(new Date()));

  const days = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(startOfMonth(month), { weekStartsOn: 1 }),
        end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 }),
      }),
    [month],
  );

  const byDay = useMemo(() => {
    const map = new Map<string, NonNullable<typeof issues>>();
    for (const issue of issues ?? []) {
      if (!issue.due_date) continue;
      const list = map.get(issue.due_date) ?? [];
      list.push(issue);
      map.set(issue.due_date, list);
    }
    return map;
  }, [issues]);

  const undated = (issues ?? []).filter((i) => !i.due_date && i.status !== "done").length;

  if (!project) return <ProjectNotFound />;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <ProjectHeader project={project} />
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <Button variant="ghost" size="icon" className="size-8" aria-label="Previous month" onClick={() => setMonth((m) => addMonths(m, -1))}>
          <ChevronLeft />
        </Button>
        <span className="w-36 text-center text-sm font-medium">{format(month, "MMMM yyyy")}</span>
        <Button variant="ghost" size="icon" className="size-8" aria-label="Next month" onClick={() => setMonth((m) => addMonths(m, 1))}>
          <ChevronRight />
        </Button>
        <Button variant="outline" size="sm" onClick={() => setMonth(startOfMonth(new Date()))}>
          Today
        </Button>
        {undated > 0 && (
          <span className="ml-auto text-xs text-muted-foreground">
            {undated} open {undated === 1 ? "issue has" : "issues have"} no due date
          </span>
        )}
      </div>
      <div className="grid grid-cols-7 border-b text-xs font-medium text-muted-foreground">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="px-2 py-1.5">
            {d}
          </div>
        ))}
      </div>
      <div className="grid flex-1 auto-rows-fr grid-cols-7 overflow-auto">
        {days.map((day) => {
          const key = format(day, "yyyy-MM-dd");
          const list = byDay.get(key) ?? [];
          return (
            <div
              key={key}
              className={cn(
                "min-h-24 border-b border-r p-1.5",
                !isSameMonth(day, month) && "bg-muted/30 text-muted-foreground",
              )}
            >
              <div
                className={cn(
                  "mb-1 flex size-6 items-center justify-center rounded-full text-xs",
                  isToday(day) && "bg-primary font-semibold text-primary-foreground",
                )}
              >
                {format(day, "d")}
              </div>
              <div className="space-y-1">
                {list.slice(0, 4).map((issue) => (
                  <button
                    key={issue.id}
                    type="button"
                    onClick={() => setSelectedIssueId(issue.id)}
                    className={cn(
                      "flex w-full items-center gap-1 truncate rounded border bg-background px-1.5 py-0.5 text-left text-xs hover:bg-muted",
                      issue.status === "done" && "text-muted-foreground line-through",
                    )}
                    title={issue.title}
                  >
                    <PriorityIcon priority={issue.priority} className="size-3 shrink-0" />
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {issueKey(project.key, issue.number)}
                    </span>
                    <span className="truncate">{issue.title}</span>
                  </button>
                ))}
                {list.length > 4 && (
                  <p className="px-1 text-[10px] text-muted-foreground">+{list.length - 4} more</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
