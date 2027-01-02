"use client";

import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  Ban,
  Bell,
  BellOff,
  Check,
  CornerDownRight,
  Link2,
  Loader2,
  Plus,
  Timer,
  Trash2,
  X,
} from "lucide-react";

import { AttachmentSection } from "@/components/issues/attachment-section";
import { CommentSection } from "@/components/issues/comment-section";
import { useSubscription } from "@/hooks/use-extras";
import { StatusIcon } from "@/components/issues/field-icons";
import { DueDatePicker } from "@/components/issues/due-date-picker";
import {
  AssigneeSelect,
  LabelPicker,
  PrioritySelect,
  StatusSelect,
} from "@/components/issues/field-selects";
import { useCanWrite, useIsAdmin, useIsClosed, useWorkspace } from "@/components/workspace-context";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  useAddIssueLink,
  useAddTimeEntry,
  useDeleteIssueById,
  useIssue,
  useIssueLinks,
  useIssueRealtime,
  usePatchIssue,
  useRemoveIssueLink,
  useSubtasks,
  useTimeEntries,
  type IssueDetail,
  type LinkedIssueRef,
} from "@/hooks/use-issue-detail";
import { useCreateIssue, useIssues } from "@/hooks/use-issues";
import { issueKey, timeAgo } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

export function IssueDetailSheet() {
  const selectedIssueId = useUiStore((s) => s.selectedIssueId);
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);

  // Links from Slack and alerts open an issue with ?issue=<id>.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("issue");
    if (id && /^[0-9a-f-]{36}$/i.test(id)) setSelectedIssueId(id);
  }, [setSelectedIssueId]);

  return (
    <Sheet
      open={Boolean(selectedIssueId)}
      onOpenChange={(open) => {
        if (!open) setSelectedIssueId(null);
      }}
    >
      <SheetContent className="w-full gap-0 p-0 sm:max-w-2xl">
        {selectedIssueId && <IssueDetailContent issueId={selectedIssueId} />}
      </SheetContent>
    </Sheet>
  );
}

function IssueDetailContent({ issueId }: { issueId: string }) {
  const { data: issue, isLoading } = useIssue(issueId);
  useIssueRealtime(issueId);

  if (isLoading || !issue) {
    return (
      <div className="space-y-4 p-6">
        <SheetTitle className="sr-only">Loading issue</SheetTitle>
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-8 w-4/5" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  return <IssueDetailBody issue={issue} />;
}

function IssueDetailBody({ issue }: { issue: IssueDetail }) {
  const canWrite = useCanWrite();
  const isAdmin = useIsAdmin();
  const { profile } = useWorkspace();
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);
  const subscription = useSubscription(issue.id);

  const patchIssue = usePatchIssue(issue.id, issue.project_id);
  const deleteIssue = useDeleteIssueById();

  const [title, setTitle] = useState(issue.title);
  const [editingDescription, setEditingDescription] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState(issue.description);

  // Adjust-during-render: pick up realtime edits (or a different issue)
  // without an effect.
  const [syncedIssue, setSyncedIssue] = useState(issue);
  if (
    syncedIssue.id !== issue.id ||
    syncedIssue.title !== issue.title ||
    syncedIssue.description !== issue.description
  ) {
    setSyncedIssue(issue);
    setTitle(issue.title);
    if (!editingDescription) setDescriptionDraft(issue.description);
  }

  const key = issueKey(issue.project.key, issue.number);

  function saveTitle() {
    const trimmed = title.trim();
    if (trimmed && trimmed !== issue.title) {
      patchIssue.mutate({ title: trimmed });
    } else {
      setTitle(issue.title);
    }
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center gap-2 border-b px-6 py-3">
        <span className="font-mono text-sm text-muted-foreground">{key}</span>
        <div className="ml-auto flex items-center gap-2">
          {subscription.loaded && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground"
              aria-label={subscription.subscribed ? "Unsubscribe" : "Subscribe"}
              title={
                subscription.subscribed
                  ? "You get updates on this issue. Click to stop."
                  : "Get updates on this issue"
              }
              onClick={() => subscription.toggle.mutate(!subscription.subscribed)}
            >
              {subscription.subscribed ? <Bell className="size-4" /> : <BellOff className="size-4" />}
            </Button>
          )}
          {canWrite && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 text-muted-foreground hover:text-destructive"
                  aria-label="Delete issue"
                >
                  <Trash2 className="size-4" />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete {key}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently deletes the issue, its subtasks and
                    comments. This cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-white hover:bg-destructive/90"
                    onClick={() =>
                      deleteIssue.mutate(
                        { id: issue.id, projectId: issue.project_id },
                        { onSuccess: () => setSelectedIssueId(null) },
                      )
                    }
                  >
                    Delete
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </div>

      <ScrollArea className="flex-1">
        <div className="space-y-6 px-6 py-5">
          {/* Title */}
          {canWrite ? (
            <Textarea
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              rows={1}
              className="min-h-0 resize-none border-none px-0 text-xl font-semibold leading-snug shadow-none focus-visible:ring-0"
              aria-label="Issue title"
            />
          ) : (
            <SheetTitle className="text-xl font-semibold">
              {issue.title}
            </SheetTitle>
          )}
          {canWrite && <SheetTitle className="sr-only">{issue.title}</SheetTitle>}

          {/* Properties */}
          <div className="flex flex-wrap items-center gap-2">
            <StatusSelect
              projectId={issue.project_id}
              value={issue.status}
              onChange={(status) => patchIssue.mutate({ status })}
            />
            <PrioritySelect
              value={issue.priority}
              onChange={(priority) => patchIssue.mutate({ priority })}
            />
            <AssigneeSelect
              value={issue.assignee_id}
              onChange={(assignee_id) => patchIssue.mutate({ assignee_id })}
            />
            <DueDatePicker
              value={issue.due_date}
              onChange={(due_date) => patchIssue.mutate({ due_date })}
            />
            <Input
              type="number"
              min={0}
              max={100}
              defaultValue={issue.story_points ?? ""}
              key={`pts-${issue.story_points}`}
              onBlur={(e) =>
                patchIssue.mutate({
                  story_points: e.target.value ? Number(e.target.value) : null,
                })
              }
              placeholder="Pts"
              className="h-8 w-16"
              aria-label="Story points"
              disabled={!canWrite}
            />
          </div>

          <LabelPicker
            value={issue.labels}
            onChange={(labels) => patchIssue.mutate({ labels })}
          />

          {/* Description */}
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Description</h3>
            {editingDescription ? (
              <div className="space-y-2">
                <Textarea
                  value={descriptionDraft}
                  onChange={(e) => setDescriptionDraft(e.target.value)}
                  className="min-h-32"
                  placeholder="Markdown supported"
                  autoFocus
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      patchIssue.mutate({ description: descriptionDraft });
                      setEditingDescription(false);
                    }}
                  >
                    Save
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditingDescription(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={!canWrite}
                onClick={() => canWrite && setEditingDescription(true)}
                className="w-full rounded-md text-left"
              >
                {issue.description ? (
                  <div className="prose prose-sm dark:prose-invert max-w-none text-sm [&_a]:text-primary [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_h1]:text-lg [&_h2]:text-base [&_h3]:text-sm [&_li]:my-0.5 [&_p]:my-1.5 [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5">
                    <ReactMarkdown>{issue.description}</ReactMarkdown>
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {canWrite ? "Click to add a description…" : "No description"}
                  </span>
                )}
              </button>
            )}
          </div>

          <Separator />

          <SubtaskSection issue={issue} canWrite={canWrite} />
          <DependencySection issue={issue} canWrite={canWrite} />
          <TimeSection issue={issue} canWrite={canWrite} userId={profile.id} />
          <AttachmentSection
            issueId={issue.id}
            canWrite={canWrite}
            userId={profile.id}
            isAdmin={isAdmin}
          />

          <Separator />

          <CommentSection issueId={issue.id} />

          <p className="pb-4 text-xs text-muted-foreground">
            Reported by {issue.reporter?.full_name ?? "unknown"} ·{" "}
            {timeAgo(issue.created_at)}
          </p>
        </div>
      </ScrollArea>
    </div>
  );
}

function IssueRefRow({
  reference,
  onOpen,
  onRemove,
}: {
  reference: LinkedIssueRef;
  onOpen: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="group flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
      <StatusIcon status={reference.status} />
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 flex-1 truncate text-left hover:underline"
      >
        {reference.title}
      </button>
      {onRemove && (
        <button
          type="button"
          aria-label="Remove"
          onClick={onRemove}
          className="hidden rounded p-0.5 text-muted-foreground hover:text-destructive group-hover:block"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function SubtaskSection({
  issue,
  canWrite,
}: {
  issue: IssueDetail;
  canWrite: boolean;
}) {
  const isClosed = useIsClosed();
  const { profile } = useWorkspace();
  const { data: subtasks } = useSubtasks(issue.id);
  const createIssue = useCreateIssue(issue.project_id);
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  // Subtasks of subtasks are hidden in the UI; keep it one level deep.
  if (issue.parent_id) return null;

  function submit() {
    const trimmed = draft.trim();
    if (!trimmed || createIssue.isPending) return;
    createIssue.mutate(
      {
        title: trimmed,
        reporter_id: profile.id,
        parent_id: issue.id,
        status: "todo",
        sort_order: -Date.now(),
      },
      {
        onSuccess: () => {
          setDraft("");
        },
      },
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <CornerDownRight className="size-3.5 text-muted-foreground" />
          Subtasks
          {subtasks && subtasks.length > 0 && (
            <span className="text-muted-foreground">
              (
              {subtasks.filter((s) => isClosed(s.status)).length}/
              {subtasks.length})
            </span>
          )}
        </h3>
        {canWrite && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-muted-foreground"
            onClick={() => setAdding(true)}
          >
            <Plus className="size-3.5" /> Add
          </Button>
        )}
      </div>
      <div className="space-y-1.5">
        {subtasks?.map((subtask) => (
          <IssueRefRow
            key={subtask.id}
            reference={subtask}
            onOpen={() => setSelectedIssueId(subtask.id)}
          />
        ))}
        {adding && (
          <div className="flex items-center gap-2">
            <Input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
                if (e.key === "Escape") setAdding(false);
              }}
              placeholder="Subtask title, then Enter"
              className="h-8"
            />
            <Button
              size="icon"
              className="size-8 shrink-0"
              aria-label="Add subtask"
              disabled={!draft.trim() || createIssue.isPending}
              onClick={submit}
            >
              {createIssue.isPending ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Check />
              )}
            </Button>
          </div>
        )}
        {!adding && subtasks?.length === 0 && (
          <p className="text-xs text-muted-foreground">No subtasks.</p>
        )}
      </div>
    </div>
  );
}

function DependencySection({
  issue,
  canWrite,
}: {
  issue: IssueDetail;
  canWrite: boolean;
}) {
  const isClosed = useIsClosed();
  const { profile } = useWorkspace();
  const { data: links } = useIssueLinks(issue.id);
  const { data: projectIssues } = useIssues(issue.project_id);
  const addLink = useAddIssueLink(issue.id);
  const removeLink = useRemoveIssueLink(issue.id);
  const setSelectedIssueId = useUiStore((s) => s.setSelectedIssueId);
  const [pickerFor, setPickerFor] = useState<"blocked_by" | "blocks" | null>(
    null,
  );

  const blockedBy =
    links?.filter(
      (l) => l.link_type === "blocks" && l.target_issue_id === issue.id,
    ) ?? [];
  const blocks =
    links?.filter(
      (l) => l.link_type === "blocks" && l.source_issue_id === issue.id,
    ) ?? [];

  const linkedIds = new Set([
    issue.id,
    ...(links?.flatMap((l) => [l.source_issue_id, l.target_issue_id]) ?? []),
  ]);
  const candidates =
    projectIssues?.filter((i) => !linkedIds.has(i.id) && !i.parent_id) ?? [];

  function addDependency(otherId: string) {
    if (!pickerFor) return;
    addLink.mutate({
      sourceId: pickerFor === "blocked_by" ? otherId : issue.id,
      targetId: pickerFor === "blocked_by" ? issue.id : otherId,
      type: "blocks",
      createdBy: profile.id,
    });
    setPickerFor(null);
  }

  const openBlockers = blockedBy.filter((l) => l.source && !isClosed(l.source.status));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Link2 className="size-3.5 text-muted-foreground" />
          Dependencies
          {openBlockers.length > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
              <Ban className="size-3" />
              blocked
            </span>
          )}
        </h3>
        {canWrite && (
          <Popover
            open={pickerFor !== null}
            onOpenChange={(open) => !open && setPickerFor(null)}
          >
            <PopoverTrigger asChild>
              <span className="flex gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-muted-foreground"
                  onClick={() => setPickerFor("blocked_by")}
                >
                  <Plus className="size-3.5" /> Blocked by
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-muted-foreground"
                  onClick={() => setPickerFor("blocks")}
                >
                  <Plus className="size-3.5" /> Blocks
                </Button>
              </span>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-0" align="end">
              <Command>
                <CommandInput placeholder="Search issues…" />
                <CommandList>
                  <CommandEmpty>No issues found.</CommandEmpty>
                  <CommandGroup>
                    {candidates.map((candidate) => (
                      <CommandItem
                        key={candidate.id}
                        value={`${candidate.number} ${candidate.title}`}
                        onSelect={() => addDependency(candidate.id)}
                      >
                        <StatusIcon status={candidate.status} />
                        <span className="truncate">{candidate.title}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        )}
      </div>

      {blockedBy.length === 0 && blocks.length === 0 ? (
        <p className="text-xs text-muted-foreground">No dependencies.</p>
      ) : (
        <div className="space-y-3">
          {blockedBy.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Blocked by
              </p>
              {blockedBy.map(
                (link) =>
                  link.source && (
                    <IssueRefRow
                      key={link.id}
                      reference={link.source}
                      onOpen={() => setSelectedIssueId(link.source!.id)}
                      onRemove={
                        canWrite ? () => removeLink.mutate(link.id) : undefined
                      }
                    />
                  ),
              )}
            </div>
          )}
          {blocks.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Blocks
              </p>
              {blocks.map(
                (link) =>
                  link.target && (
                    <IssueRefRow
                      key={link.id}
                      reference={link.target}
                      onOpen={() => setSelectedIssueId(link.target!.id)}
                      onRemove={
                        canWrite ? () => removeLink.mutate(link.id) : undefined
                      }
                    />
                  ),
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TimeSection({
  issue,
  canWrite,
  userId,
}: {
  issue: IssueDetail;
  canWrite: boolean;
  userId: string;
}) {
  const { data: entries } = useTimeEntries(issue.id);
  const addEntry = useAddTimeEntry(issue.id);
  const [minutes, setMinutes] = useState("");
  const [note, setNote] = useState("");

  const total = entries?.reduce((sum, e) => sum + e.minutes, 0) ?? 0;
  const hours = Math.floor(total / 60);
  const mins = total % 60;

  function submit() {
    const value = Number(minutes);
    if (!value || value <= 0 || addEntry.isPending) return;
    addEntry.mutate(
      { minutes: Math.round(value), note: note.trim(), userId },
      {
        onSuccess: () => {
          setMinutes("");
          setNote("");
        },
      },
    );
  }

  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <Timer className="size-3.5 text-muted-foreground" />
        Time tracked
        {total > 0 && (
          <span className="text-muted-foreground">
            {hours > 0 && `${hours}h `}
            {mins > 0 && `${mins}m`}
          </span>
        )}
      </h3>

      {canWrite && (
        <div className="flex items-center gap-2">
          <Input
            type="number"
            min={1}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            placeholder="Min"
            className="h-8 w-20"
            aria-label="Minutes"
          />
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What did you work on?"
            className="h-8 flex-1"
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            disabled={!minutes || addEntry.isPending}
            onClick={submit}
          >
            Log
          </Button>
        </div>
      )}

      {entries && entries.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {entries.slice(0, 5).map((entry) => (
            <li key={entry.id}>
              <span className="font-medium text-foreground">
                {entry.minutes}m
              </span>{" "}
              by {entry.user?.full_name ?? "unknown"}
              {entry.note && ` — ${entry.note}`} · {timeAgo(entry.created_at)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
