import type { IssuePriority, IssueStatus } from "@/lib/database.types";

export const APP_NAME = "ProjectFlow";

export type StatusCategory = "backlog" | "unstarted" | "started" | "completed" | "canceled";

export interface StatusInfo {
  value: IssueStatus;
  label: string;
  category: StatusCategory;
  /** Hex used for icons and charts */
  hex: string;
}

/** The workflow every new project starts with; each project can change its own. */
export const STATUSES: StatusInfo[] = [
  { value: "backlog", label: "Backlog", category: "backlog", hex: "#6B7280" },
  { value: "todo", label: "Todo", category: "unstarted", hex: "#64748B" },
  { value: "in_progress", label: "In Progress", category: "started", hex: "#3B82F6" },
  { value: "in_review", label: "In Review", category: "started", hex: "#8B5CF6" },
  { value: "done", label: "Done", category: "completed", hex: "#10B981" },
  { value: "canceled", label: "Canceled", category: "canceled", hex: "#9CA3AF" },
];

export const STATUS_CATEGORIES: { value: StatusCategory; label: string }[] = [
  { value: "backlog", label: "Backlog" },
  { value: "unstarted", label: "Not started" },
  { value: "started", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "canceled", label: "Canceled" },
];

export const isClosedCategory = (category: StatusCategory) =>
  category === "completed" || category === "canceled";

export const PRIORITIES: {
  value: IssuePriority;
  label: string;
  color: string;
  hex: string;
}[] = [
  { value: "urgent", label: "Urgent", color: "text-red-500", hex: "#EF4444" },
  { value: "high", label: "High", color: "text-orange-500", hex: "#F97316" },
  { value: "medium", label: "Medium", color: "text-amber-500", hex: "#F59E0B" },
  { value: "low", label: "Low", color: "text-slate-400", hex: "#94A3B8" },
  { value: "none", label: "No priority", color: "text-muted-foreground", hex: "#CBD5E1" },
];

/** Default-workflow lookup; inside a workspace prefer useStatusLookup(). */
export const statusMeta = (value: IssueStatus): StatusInfo =>
  STATUSES.find((s) => s.value === value) ?? {
    value,
    label: value.replace(/_/g, " "),
    category: "unstarted",
    hex: "#64748B",
  };

export const priorityMeta = (value: IssuePriority) =>
  PRIORITIES.find((p) => p.value === value) ?? PRIORITIES[2];

/** Suggested labels offered in the label picker; free-form input is allowed too. */
export const SUGGESTED_LABELS = [
  "bug",
  "feature",
  "improvement",
  "design",
  "docs",
  "backend",
  "frontend",
  "infra",
  "urgent-fix",
];

/** Keywords used by the smart-defaults heuristic to auto-suggest labels. */
export const LABEL_KEYWORDS: Record<string, string[]> = {
  bug: ["bug", "broken", "crash", "error", "fails", "fix", "regression"],
  feature: ["feature", "add", "new", "implement", "support"],
  design: ["design", "ui", "ux", "style", "layout", "css"],
  docs: ["docs", "documentation", "readme", "guide"],
  backend: ["api", "database", "server", "backend", "endpoint", "sql"],
  frontend: ["frontend", "component", "page", "react", "render"],
  infra: ["deploy", "ci", "docker", "infra", "pipeline", "build"],
};
