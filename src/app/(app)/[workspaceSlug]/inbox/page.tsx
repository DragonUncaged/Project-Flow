"use client";

import { CheckCheck, Inbox } from "lucide-react";

import { useWorkspace } from "@/components/workspace-context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useInbox, useMarkRead, type InboxItem } from "@/hooks/use-extras";
import { statusMeta } from "@/lib/constants";
import type { IssueStatus } from "@/lib/database.types";
import { cn, initials, issueKey, timeAgo } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

function describe(item: InboxItem) {
  switch (item.kind) {
    case "assigned":
      return "assigned you";
    case "mentioned":
      return "mentioned you";
    case "commented":
      return "commented";
    case "status_changed":
      return `moved it to ${statusMeta((item.data.to ?? "todo") as IssueStatus).label}`;
  }
}

export default function InboxPage() {
  const { workspace, profile } = useWorkspace();
  const { data: items, isLoading } = useInbox(workspace.id, profile.id);
  const markRead = useMarkRead(workspace.id);
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);
  const unread = items?.filter((i) => !i.read_at).length ?? 0;

  return (
    <div className="flex-1 p-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Inbox</h1>
          <p className="text-sm text-muted-foreground">
            Assignments, mentions and updates on issues you follow.
          </p>
        </div>
        {unread > 0 && (
          <Button variant="outline" size="sm" onClick={() => markRead.mutate("all")}>
            <CheckCheck />
            Mark all read
          </Button>
        )}
      </div>

      {isLoading && (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      )}

      {items && items.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-20 text-center text-muted-foreground">
          <Inbox className="size-8" />
          <p className="text-sm">Nothing here yet.</p>
        </div>
      )}

      <div className="divide-y rounded-lg border">
        {items?.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cn(
              "flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50",
              !item.read_at && "bg-primary/5",
            )}
            onClick={() => {
              if (!item.read_at) markRead.mutate([item.id]);
              if (item.issue) setSelectedIssueId(item.issue.id);
            }}
          >
            <Avatar className="mt-0.5 size-7">
              <AvatarImage src={item.actor?.avatar_url ?? undefined} />
              <AvatarFallback className="text-[10px]">
                {initials(item.actor?.full_name ?? "?")}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                <span className="font-medium">{item.actor?.full_name ?? "Someone"}</span>{" "}
                {describe(item)}
                {item.issue && (
                  <>
                    {" "}on{" "}
                    <span className="font-mono text-xs text-muted-foreground">
                      {issueKey(item.issue.project_key, item.issue.number)}
                    </span>{" "}
                    <span className="font-medium">{item.issue.title}</span>
                  </>
                )}
              </p>
              {item.data.preview && (
                <p className="mt-0.5 truncate text-sm text-muted-foreground">{item.data.preview}</p>
              )}
            </div>
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(item.created_at)}</span>
            {!item.read_at && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />}
          </button>
        ))}
      </div>
    </div>
  );
}
