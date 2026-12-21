import { clsx, type ClassValue } from "clsx";
import { formatDistanceToNowStrict, isBefore, startOfToday } from "date-fns";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s-]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join("") || "?"
  );
}

export function timeAgo(date: string | Date) {
  return formatDistanceToNowStrict(new Date(date), { addSuffix: true });
}

/** Past its due date and still open (closed issues have completed_at). */
export function isOverdue(dueDate: string | null, completedAt: string | null) {
  if (!dueDate || completedAt) return false;
  return isBefore(new Date(dueDate), startOfToday());
}

/** Key for an issue like PROJ-42. */
export function issueKey(projectKey: string, number: number) {
  return `${projectKey}-${number}`;
}

export function suggestProjectKey(name: string) {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "PROJ";
  if (words.length === 1) return words[0]!.slice(0, 4);
  return words
    .slice(0, 4)
    .map((w) => w[0]!)
    .join("");
}
