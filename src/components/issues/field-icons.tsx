import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleEllipsis,
  Minus,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
} from "lucide-react";

import type { IssuePriority, IssueStatus } from "@/lib/database.types";
import { priorityMeta, statusMeta } from "@/lib/constants";
import { cn } from "@/lib/utils";

const STATUS_ICONS: Record<IssueStatus, typeof Circle> = {
  backlog: CircleDashed,
  todo: Circle,
  in_progress: CircleDot,
  in_review: CircleEllipsis,
  done: CircleCheck,
};

export function StatusIcon({
  status,
  className,
}: {
  status: IssueStatus;
  className?: string;
}) {
  const Icon = STATUS_ICONS[status] ?? Circle;
  return (
    <Icon className={cn("size-4 shrink-0", statusMeta(status).color, className)} />
  );
}

const PRIORITY_ICONS: Record<IssuePriority, typeof Minus> = {
  urgent: TriangleAlert,
  high: SignalHigh,
  medium: SignalMedium,
  low: SignalLow,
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
