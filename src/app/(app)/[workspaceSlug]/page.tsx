"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { subDays } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Inbox } from "lucide-react";

import { PriorityIcon, StatusIcon } from "@/components/issues/field-icons";
import { useWorkspace } from "@/components/workspace-context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceIssues } from "@/hooks/use-issues";
import type { Activity, Profile } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/client";
import { initials, isOverdue, issueKey, timeAgo } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

type ActivityWithActor = Activity & { actor: Profile | null };

function describeActivity(activity: ActivityWithActor) {
  const details = activity.details as Record<
    string,
    { from?: string; to?: string } | string | number
  >;
  if (activity.action === "issue_created") {
    return `created “${String(details.title ?? "an issue")}”`;
  }
  const changed = Object.keys(details);
  if (changed.includes("status")) {
    const change = details.status as { from?: string; to?: string };
    return `moved an issue to ${String(change.to ?? "").replace("_", " ")}`;
  }
  if (changed.includes("assignee_id")) return "reassigned an issue";
  if (changed.includes("priority")) return "changed an issue's priority";
  if (changed.includes("title")) return "renamed an issue";
  return "updated an issue";
}

export default function DashboardPage() {
  const { workspace, profile } = useWorkspace();
  const { data: issues, isLoading } = useWorkspaceIssues(workspace.id);
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);

  const supabase = useMemo(() => createClient(), []);
  const { data: activities } = useQuery({
    queryKey: ["activities", workspace.id],
    queryFn: async (): Promise<ActivityWithActor[]> => {
      const { data, error } = await supabase
        .from("activities")
        .select("*, actor:profiles(*)")
        .eq("workspace_id", workspace.id)
        .order("created_at", { ascending: false })
        .limit(12);
      if (error) throw error;
      return data as unknown as ActivityWithActor[];
    },
  });

  const myIssues = useMemo(
    () =>
      (issues ?? [])
        .filter((i) => i.assignee_id === profile.id && i.status !== "done")
        .slice(0, 8),
    [issues, profile.id],
  );

  // Snapshot the cutoff once per mount; ISO strings compare lexicographically.
  const [weekAgoIso] = useState(() => subDays(new Date(), 7).toISOString());

  const stats = useMemo(() => {
    const all = issues ?? [];
    return {
      open: all.filter((i) => i.status !== "done").length,
      inProgress: all.filter((i) => i.status === "in_progress").length,
      overdue: all.filter((i) => isOverdue(i.due_date, i.status)).length,
      doneThisWeek: all.filter(
        (i) => i.completed_at && i.completed_at >= weekAgoIso,
      ).length,
    };
  }, [issues, weekAgoIso]);

  const firstName = profile.full_name.split(" ")[0];

  return (
    <div className="flex-1 space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold">
          Welcome back, {firstName}
        </h1>
        <p className="text-sm text-muted-foreground">
          Here&apos;s what&apos;s happening in {workspace.name}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Open issues", value: stats.open },
          { label: "In progress", value: stats.inProgress },
          { label: "Done this week", value: stats.doneThisWeek },
          { label: "Overdue", value: stats.overdue, alert: stats.overdue > 0 },
        ].map((stat) => (
          <Card key={stat.label}>
            <CardContent>
              <p
                className={`text-2xl font-semibold tabular-nums ${
                  stat.alert ? "text-destructive" : ""
                }`}
              >
                {isLoading ? "–" : stat.value}
              </p>
              <p className="text-xs text-muted-foreground">{stat.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        {/* Assigned to me */}
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base">Assigned to you</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {isLoading && (
              <>
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-3/4" />
              </>
            )}
            {!isLoading && myIssues.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <Inbox className="size-8 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">
                  Nothing assigned to you. Enjoy the calm!
                </p>
              </div>
            )}
            {myIssues.map((issue) => (
              <button
                key={issue.id}
                type="button"
                onClick={() => setSelectedIssueId(issue.id)}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
              >
                <StatusIcon status={issue.status} />
                <span className="font-mono text-xs text-muted-foreground">
                  {issueKey(issue.project.key, issue.number)}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">
                  {issue.title}
                </span>
                <PriorityIcon priority={issue.priority} />
                {isOverdue(issue.due_date, issue.status) && (
                  <span className="text-xs font-medium text-destructive">
                    overdue
                  </span>
                )}
              </button>
            ))}
            {!isLoading && myIssues.length > 0 && (
              <Link
                href={`/${workspace.slug}/projects`}
                className="mt-2 flex items-center gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                View all projects <ArrowRight className="size-3" />
              </Link>
            )}
          </CardContent>
        </Card>

        {/* Activity feed */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Recent activity</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {activities?.length === 0 && (
              <p className="py-4 text-sm text-muted-foreground">
                No activity yet. Create an issue to get things moving.
              </p>
            )}
            {activities?.map((activity) => (
              <button
                key={activity.id}
                type="button"
                onClick={() =>
                  activity.issue_id && setSelectedIssueId(activity.issue_id)
                }
                className="flex w-full items-start gap-2.5 text-left"
              >
                <Avatar className="mt-0.5 size-6">
                  <AvatarImage
                    src={activity.actor?.avatar_url ?? undefined}
                  />
                  <AvatarFallback className="text-[9px]">
                    {initials(activity.actor?.full_name ?? "?")}
                  </AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">
                    {activity.actor?.full_name ?? "Someone"}
                  </span>{" "}
                  <span className="text-muted-foreground">
                    {describeActivity(activity)}
                  </span>
                  <span className="block text-xs text-muted-foreground/70">
                    {timeAgo(activity.created_at)}
                  </span>
                </span>
              </button>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
