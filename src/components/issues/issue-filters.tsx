"use client";

import { Search, X } from "lucide-react";

import { PriorityIcon, StatusIcon } from "@/components/issues/field-icons";
import { useProjectStatuses, useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PRIORITIES } from "@/lib/constants";
import type {
  IssuePriority,
  IssueStatus,
  IssueWithRelations,
} from "@/lib/database.types";

export interface IssueFilters {
  search: string;
  status: IssueStatus | "all";
  priority: IssuePriority | "all";
  assignee: string | "all" | "unassigned";
  label: string | "all";
}

export const EMPTY_FILTERS: IssueFilters = {
  search: "",
  status: "all",
  priority: "all",
  assignee: "all",
  label: "all",
};

export function applyFilters(
  issues: IssueWithRelations[],
  filters: IssueFilters,
): IssueWithRelations[] {
  const search = filters.search.trim().toLowerCase();
  return issues.filter((issue) => {
    if (filters.status !== "all" && issue.status !== filters.status)
      return false;
    if (filters.priority !== "all" && issue.priority !== filters.priority)
      return false;
    if (filters.assignee === "unassigned" && issue.assignee_id !== null)
      return false;
    if (
      filters.assignee !== "all" &&
      filters.assignee !== "unassigned" &&
      issue.assignee_id !== filters.assignee
    )
      return false;
    if (filters.label !== "all" && !issue.labels.includes(filters.label))
      return false;
    if (
      search &&
      !issue.title.toLowerCase().includes(search) &&
      !issue.description.toLowerCase().includes(search) &&
      !String(issue.number).includes(search)
    )
      return false;
    return true;
  });
}

export function IssueFilterBar({
  filters,
  onChange,
  availableLabels,
  projectId,
}: {
  filters: IssueFilters;
  onChange: (filters: IssueFilters) => void;
  availableLabels: string[];
  /** Whose workflow the status filter offers. */
  projectId?: string | null;
}) {
  const { members } = useWorkspace();
  const statuses = useProjectStatuses(projectId);
  const isFiltered =
    filters.search !== "" ||
    filters.status !== "all" ||
    filters.priority !== "all" ||
    filters.assignee !== "all" ||
    filters.label !== "all";

  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={filters.search}
          onChange={(e) => onChange({ ...filters, search: e.target.value })}
          placeholder="Search issues…"
          className="h-8 w-56 pl-8"
        />
      </div>

      <Select
        value={filters.status}
        onValueChange={(status) =>
          onChange({ ...filters, status: status as IssueFilters["status"] })
        }
      >
        <SelectTrigger size="sm" className="h-8 gap-1.5">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All statuses</SelectItem>
          {statuses.map((status) => (
            <SelectItem key={status.value} value={status.value}>
              <StatusIcon status={status.value} />
              {status.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={filters.priority}
        onValueChange={(priority) =>
          onChange({
            ...filters,
            priority: priority as IssueFilters["priority"],
          })
        }
      >
        <SelectTrigger size="sm" className="h-8 gap-1.5">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All priorities</SelectItem>
          {PRIORITIES.map((priority) => (
            <SelectItem key={priority.value} value={priority.value}>
              <PriorityIcon priority={priority.value} />
              {priority.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={filters.assignee}
        onValueChange={(assignee) => onChange({ ...filters, assignee })}
      >
        <SelectTrigger size="sm" className="h-8 gap-1.5">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All assignees</SelectItem>
          <SelectItem value="unassigned">Unassigned</SelectItem>
          {members
            .filter((m) => m.profile)
            .map((member) => (
              <SelectItem key={member.user_id} value={member.user_id}>
                {member.profile!.full_name}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>

      {availableLabels.length > 0 && (
        <Select
          value={filters.label}
          onValueChange={(label) => onChange({ ...filters, label })}
        >
          <SelectTrigger size="sm" className="h-8 gap-1.5">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All labels</SelectItem>
            {availableLabels.map((label) => (
              <SelectItem key={label} value={label}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {isFiltered && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 text-muted-foreground"
          onClick={() => onChange(EMPTY_FILTERS)}
        >
          <X className="size-3.5" />
          Clear
        </Button>
      )}
    </div>
  );
}
