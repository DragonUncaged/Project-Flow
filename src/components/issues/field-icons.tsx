"use client";

import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleX,
  Minus,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
} from "lucide-react";

import type { IssuePriority, IssueStatus } from "@/lib/database.types";
import { useStatusLookup } from "@/components/workspace-context";
import { priorityMeta, type StatusCategory } from "@/lib/constants";
import { cn } from "@/lib/utils";

const CATEGORY_ICONS: Record<StatusCategory, typeof Circle> = {
  backlog: CircleDashed,
  unstarted: Circle,
  started: CircleDot,
  completed: CircleCheck,
  canceled: CircleX,
};

export function StatusIcon({
  status,
  className,
}: {
  status: IssueStatus;
  className?: string;
}) {
  const meta = useStatusLookup()(status);
  const Icon = CATEGORY_ICONS[meta.category] ?? Circle;
  return <Icon className={cn("size-4 shrink-0", className)} style={{ color: meta.hex }} />;
}

const PRIORITY_ICONS: Record<IssuePriority, typeof Minus> = {
  urgent: TriangleAlert,
  high: SignalHigh,
  medium: SignalMedium,
  low: SignalLow,
  none: Minus,
};

export function PriorityIcon({
  priority,
  className,
}: {
  priority: IssuePriority;
  className?: string;
}) {
  const Icon = PRIORITY_ICONS[priority] ?? Minus;
  return (
    <Icon
      className={cn("size-4 shrink-0", priorityMeta(priority).color, className)}
    />
  );
}
