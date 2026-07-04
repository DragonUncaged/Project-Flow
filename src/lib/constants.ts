import type { IssuePriority, IssueStatus } from "@/lib/database.types";

export const APP_NAME = "ProjectFlow";

export const STATUSES: {
  value: IssueStatus;
  label: string;
  /** Tailwind text color for the status icon/dot */
  color: string;
  /** Hex used by charts */
  hex: string;
}[] = [
  { value: "backlog", label: "Backlog", color: "text-muted-foreground", hex: "#6B7280" },
  { value: "todo", label: "Todo", color: "text-slate-500", hex: "#64748B" },
  { value: "in_progress", label: "In Progress", color: "text-blue-500", hex: "#3B82F6" },
  { value: "in_review", label: "In Review", color: "text-violet-500", hex: "#8B5CF6" },
  { value: "done", label: "Done", color: "text-emerald-500", hex: "#10B981" },
];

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
];

export const statusMeta = (value: IssueStatus) =>
  STATUSES.find((s) => s.value === value) ?? STATUSES[1];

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
