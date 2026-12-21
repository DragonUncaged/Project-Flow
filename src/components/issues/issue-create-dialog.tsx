"use client";

import { useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { DueDatePicker } from "@/components/issues/due-date-picker";
import {
  AssigneeSelect,
  LabelPicker,
  PrioritySelect,
  StatusSelect,
} from "@/components/issues/field-selects";
import { useProjectStatuses, useWorkspace } from "@/components/workspace-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCreateIssue, useIssues } from "@/hooks/use-issues";
import type { IssuePriority, IssueStatus } from "@/lib/database.types";
import { suggestAssignee, suggestLabels } from "@/lib/smart";
import { issueKey } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

export function IssueCreateDialog() {
  const { projects } = useWorkspace();
  const pathname = usePathname();

  const open = useUiStore((s) => s.createIssueOpen);
  const setOpen = useUiStore((s) => s.setCreateIssueOpen);
  const requestedProjectId = useUiStore((s) => s.createIssueProjectId);

  // Default to the project whose page the user is on, if any.
  const projectFromPath = useMemo(
    () =>
      projects.find((p) => pathname.includes(`/projects/${p.key}`))?.id ?? null,
    [projects, pathname],
  );

  const defaultProjectId =
    requestedProjectId ?? projectFromPath ?? projects[0]?.id ?? "";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New issue</DialogTitle>
          <DialogDescription className="sr-only">
            Create a new issue
          </DialogDescription>
        </DialogHeader>
        {/* Remounts on every open, so form state always starts fresh. */}
        {open && (
          <CreateIssueForm
            defaultProjectId={defaultProjectId}
            onClose={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateIssueForm({
  defaultProjectId,
  onClose,
}: {
  defaultProjectId: string;
  onClose: () => void;
}) {
  const { projects, members, profile } = useWorkspace();

  const [projectId, setProjectId] = useState(defaultProjectId);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const projectStatuses = useProjectStatuses(projectId);
  const [chosenStatus, setStatus] = useState<IssueStatus | null>(null);
  // A choice only counts while it exists in the selected project's workflow.
  const status =
    chosenStatus && projectStatuses.some((s) => s.value === chosenStatus)
      ? chosenStatus
      : (projectStatuses.find((s) => s.category === "unstarted") ?? projectStatuses[0]).value;
  const [priority, setPriority] = useState<IssuePriority>("medium");
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [storyPoints, setStoryPoints] = useState<string>("");

  const { data: projectIssues } = useIssues(projectId);
  const createIssue = useCreateIssue(projectId);
  const project = projects.find((p) => p.id === projectId);

  // Smart defaults: suggest labels from the text, an assignee from history.
  const suggestedLabels = useMemo(
    () =>
      title.length > 3
        ? suggestLabels(title, description).filter((l) => !labels.includes(l))
        : [],
    [title, description, labels],
  );

  const assigneeSuggestion = useMemo(() => {
    if (assigneeId || !projectIssues) return null;
    return suggestAssignee(members, projectIssues, labels);
  }, [assigneeId, projectIssues, members, labels]);

  const suggestedProfile = assigneeSuggestion
    ? members.find((m) => m.user_id === assigneeSuggestion.userId)?.profile
    : null;

  async function handleSubmit() {
    if (!projectId || !title.trim() || createIssue.isPending) return;

    createIssue.mutate(
      {
        title: title.trim(),
        description,
        status,
        priority,
        assignee_id: assigneeId,
        reporter_id: profile.id,
        labels,
        due_date: dueDate,
        story_points: storyPoints ? Number(storyPoints) : null,
        sort_order: -Date.now(),
      },
      {
        onSuccess: (issue) => {
          toast.success(
            `${project ? issueKey(project.key, issue.number) : "Issue"} created`,
          );
          onClose();
        },
      },
    );
  }

  if (projects.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Create a project first — issues live inside projects.
      </p>
    );
  }

  return (
    <div
      className="space-y-4"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") handleSubmit();
      }}
    >
      <Select value={projectId} onValueChange={setProjectId}>
        <SelectTrigger size="sm" className="w-fit gap-1.5">
          <SelectValue placeholder="Project" />
        </SelectTrigger>
        <SelectContent>
          {projects.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              <span className="font-mono text-xs">{p.key}</span> {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Input
        autoFocus
        placeholder="Issue title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className="border-none px-0 text-base font-medium shadow-none focus-visible:ring-0 md:text-lg"
        maxLength={255}
      />

      <Textarea
        placeholder="Add a description… (Markdown supported)"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        className="min-h-24 resize-none border-none px-0 shadow-none focus-visible:ring-0"
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusSelect value={status} onChange={setStatus} projectId={projectId} />
        <PrioritySelect value={priority} onChange={setPriority} />
        <AssigneeSelect value={assigneeId} onChange={setAssigneeId} />
        <DueDatePicker value={dueDate} onChange={setDueDate} />
        <Input
          type="number"
          min={0}
          max={100}
          placeholder="Pts"
          value={storyPoints}
          onChange={(e) => setStoryPoints(e.target.value)}
          className="h-8 w-16"
          aria-label="Story points"
        />
      </div>

      <LabelPicker value={labels} onChange={setLabels} />

      {(suggestedLabels.length > 0 || suggestedProfile) && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-dashed bg-muted/40 p-2 text-xs text-muted-foreground">
          <Sparkles className="size-3.5 text-primary" />
          {suggestedLabels.map((label) => (
            <Badge
              key={label}
              variant="outline"
              className="cursor-pointer hover:bg-accent"
              onClick={() => setLabels([...labels, label])}
            >
              + {label}
            </Badge>
          ))}
          {suggestedProfile && assigneeSuggestion && (
            <button
              type="button"
              className="underline-offset-2 hover:text-foreground hover:underline"
              onClick={() => setAssigneeId(assigneeSuggestion.userId)}
            >
              Assign {suggestedProfile.full_name} — {assigneeSuggestion.reason}
            </button>
          )}
        </div>
      )}

      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          onClick={handleSubmit}
          disabled={!projectId || !title.trim() || createIssue.isPending}
        >
          {createIssue.isPending && <Loader2 className="animate-spin" />}
          Create issue
          <kbd className="ml-1 hidden rounded bg-primary-foreground/20 px-1 font-mono text-[10px] sm:inline">
            ⌘↵
          </kbd>
        </Button>
      </DialogFooter>
    </div>
  );
}
