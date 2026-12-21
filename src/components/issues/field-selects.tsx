"use client";

import { useState } from "react";
import { Check, ChevronsUpDown, Tag, UserCircle2, X } from "lucide-react";

import { PriorityIcon, StatusIcon } from "@/components/issues/field-icons";
import { useProjectStatuses, useWorkspace } from "@/components/workspace-context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { LabelChip } from "@/components/issues/label-chip";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PRIORITIES, SUGGESTED_LABELS } from "@/lib/constants";
import type { IssuePriority, IssueStatus } from "@/lib/database.types";
import { cn, initials } from "@/lib/utils";

export function StatusSelect({
  value,
  onChange,
  projectId,
  className,
}: {
  value: IssueStatus;
  onChange: (value: IssueStatus) => void;
  /** Whose workflow to offer. */
  projectId: string | null | undefined;
  className?: string;
}) {
  const statuses = useProjectStatuses(projectId);
  return (
    <Select value={value} onValueChange={(v) => onChange(v as IssueStatus)}>
      <SelectTrigger className={cn("h-8 gap-1.5", className)} size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {statuses.map((status) => (
          <SelectItem key={status.value} value={status.value}>
            <StatusIcon status={status.value} />
            {status.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function PrioritySelect({
  value,
  onChange,
  className,
}: {
  value: IssuePriority;
  onChange: (value: IssuePriority) => void;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as IssuePriority)}>
      <SelectTrigger className={cn("h-8 gap-1.5", className)} size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PRIORITIES.map((priority) => (
          <SelectItem key={priority.value} value={priority.value}>
            <PriorityIcon priority={priority.value} />
            {priority.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function AssigneeSelect({
  value,
  onChange,
  className,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  className?: string;
}) {
  const { members } = useWorkspace();
  const [open, setOpen] = useState(false);

  const selected = members.find((m) => m.user_id === value)?.profile;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          role="combobox"
          className={cn("h-8 justify-between gap-1.5 font-normal", className)}
        >
          {selected ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <Avatar className="size-4">
                <AvatarImage src={selected.avatar_url ?? undefined} />
                <AvatarFallback className="text-[8px]">
                  {initials(selected.full_name)}
                </AvatarFallback>
              </Avatar>
              <span className="truncate">{selected.full_name}</span>
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <UserCircle2 className="size-4" />
              Unassigned
            </span>
          )}
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandInput placeholder="Assign to…" />
          <CommandList>
            <CommandEmpty>No member found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="unassigned"
                onSelect={() => {
                  onChange(null);
                  setOpen(false);
                }}
              >
                <UserCircle2 className="size-4 text-muted-foreground" />
                Unassigned
                {value === null && <Check className="ml-auto size-4" />}
              </CommandItem>
              {members
                .filter((m) => m.profile)
                .map((member) => (
                  <CommandItem
                    key={member.user_id}
                    value={member.profile!.full_name}
                    onSelect={() => {
                      onChange(member.user_id);
                      setOpen(false);
                    }}
                  >
                    <Avatar className="size-4">
                      <AvatarImage
                        src={member.profile!.avatar_url ?? undefined}
                      />
                      <AvatarFallback className="text-[8px]">
                        {initials(member.profile!.full_name)}
                      </AvatarFallback>
                    </Avatar>
                    {member.profile!.full_name}
                    {value === member.user_id && (
                      <Check className="ml-auto size-4" />
                    )}
                  </CommandItem>
                ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function LabelPicker({
  value,
  onChange,
  className,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const { labels } = useWorkspace();
  const options = Array.from(new Set([...labels.map((l) => l.name), ...SUGGESTED_LABELS, ...value]));
  const cleanSearch = search.trim().toLowerCase().replace(/\s+/g, "-");

  function toggle(label: string) {
    onChange(
      value.includes(label)
        ? value.filter((l) => l !== label)
        : [...value, label],
    );
  }

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {value.map((label) => (
        <LabelChip key={label} name={label} className="pr-1">
          <button
            type="button"
            aria-label={`Remove ${label}`}
            onClick={() => toggle(label)}
            className="rounded-full p-0.5 hover:bg-muted-foreground/20"
          >
            <X className="size-3" />
          </button>
        </LabelChip>
      ))}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 border-dashed font-normal text-muted-foreground"
          >
            <Tag className="size-3.5" />
            {value.length === 0 ? "Add labels" : "Edit"}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-0" align="start">
          <Command>
            <CommandInput
              placeholder="Search or create…"
              value={search}
              onValueChange={setSearch}
            />
            <CommandList>
              <CommandGroup>
                {options
                  .filter((label) => !cleanSearch || label.includes(cleanSearch))
                  .map((label) => (
                    <CommandItem
                      key={label}
                      value={label}
                      onSelect={() => toggle(label)}
                    >
                      <Tag className="size-3.5 text-muted-foreground" />
                      {label}
                      {value.includes(label) && (
                        <Check className="ml-auto size-4" />
                      )}
                    </CommandItem>
                  ))}
                {cleanSearch && !options.includes(cleanSearch) && (
                  <CommandItem
                    value={`create-${cleanSearch}`}
                    onSelect={() => {
                      toggle(cleanSearch);
                      setSearch("");
                    }}
                  >
                    Create “{cleanSearch}”
                  </CommandItem>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
