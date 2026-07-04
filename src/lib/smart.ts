import { LABEL_KEYWORDS } from "@/lib/constants";
import type { Issue, MemberWithProfile } from "@/lib/database.types";

/**
 * Smart defaults — lightweight heuristics that run entirely client-side.
 * (The spec's AI-powered versions can swap in later behind the same API.)
 */

/** Suggest labels from keywords found in the title/description. */
export function suggestLabels(title: string, description: string): string[] {
  const text = `${title} ${description}`.toLowerCase();
  const suggestions: string[] = [];

  for (const [label, keywords] of Object.entries(LABEL_KEYWORDS)) {
    if (keywords.some((keyword) => text.includes(keyword))) {
      suggestions.push(label);
    }
  }

  return suggestions.slice(0, 3);
}

/**
 * Suggest an assignee: prefer whoever handled the most issues sharing a
 * label with this one; fall back to the member with the least open work.
 */
export function suggestAssignee(
  members: MemberWithProfile[],
  issues: Issue[],
  labels: string[],
): { userId: string; reason: string } | null {
  const eligible = members.filter((m) => m.role !== "viewer" && m.profile);
  if (eligible.length === 0) return null;

  if (labels.length > 0) {
    const scores = new Map<string, number>();
    for (const issue of issues) {
      if (!issue.assignee_id) continue;
      if (issue.labels.some((l) => labels.includes(l))) {
        scores.set(issue.assignee_id, (scores.get(issue.assignee_id) ?? 0) + 1);
      }
    }
    let best: { userId: string; count: number } | null = null;
    for (const member of eligible) {
      const count = scores.get(member.user_id) ?? 0;
      if (count > 0 && (!best || count > best.count)) {
        best = { userId: member.user_id, count };
      }
    }
    if (best) {
      const label = labels[0];
      return {
        userId: best.userId,
        reason: `handled ${best.count} recent “${label}” issue${best.count === 1 ? "" : "s"}`,
      };
    }
  }

  // Fall back to the least-loaded member.
  const openCounts = new Map<string, number>();
  for (const issue of issues) {
    if (issue.assignee_id && issue.status !== "done") {
      openCounts.set(
        issue.assignee_id,
        (openCounts.get(issue.assignee_id) ?? 0) + 1,
      );
    }
  }
  const leastLoaded = [...eligible].sort(
    (a, b) =>
      (openCounts.get(a.user_id) ?? 0) - (openCounts.get(b.user_id) ?? 0),
  )[0];

  return leastLoaded
    ? { userId: leastLoaded.user_id, reason: "has the lightest workload" }
    : null;
}
