"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import type {
  Database,
  Issue,
  IssueLinkType,
  IssueWithRelations,
  TimeEntry,
} from "@/lib/database.types";
import { api } from "@/lib/api";
import { useLiveInvalidate } from "@/hooks/use-live";
import { issuesKey } from "@/hooks/use-issues";

type IssueUpdate = Database["public"]["Tables"]["issues"]["Update"];

const issueKey = (id: string) => ["issue", id] as const;
const subtasksKey = (id: string) => ["subtasks", id] as const;
const linksKey = (id: string) => ["issue-links", id] as const;
const timeKey = (id: string) => ["time-entries", id] as const;

export type IssueDetail = IssueWithRelations & {
  project: { id: string; key: string; name: string; workspace_id: string };
};

export type LinkedIssueRef = Pick<
  Issue,
  "id" | "title" | "number" | "status" | "project_id"
>;

export interface IssueLinkWithIssues {
  id: string;
  source_issue_id: string;
  target_issue_id: string;
  link_type: IssueLinkType;
  source: LinkedIssueRef | null;
  target: LinkedIssueRef | null;
}

export function useIssue(id: string | null) {
  return useQuery({
    enabled: Boolean(id),
    queryKey: issueKey(id ?? ""),
    queryFn: () => api<IssueDetail>(`issues/${id}`),
  });
}

/** Keep the open issue in sync with edits made by anyone. */
export function useIssueRealtime(id: string | null) {
  useLiveInvalidate(id ? `issue:${id}` : null, issueKey(id ?? ""));
  useLiveInvalidate(id ? `issue:${id}` : null, linksKey(id ?? ""));
  useLiveInvalidate(id ? `issue:${id}` : null, timeKey(id ?? ""));
  useLiveInvalidate(id ? `issue:${id}` : null, subtasksKey(id ?? ""));
}

export function usePatchIssue(id: string, projectId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: IssueUpdate) => {
      await api(`issues/${id}`, { method: "PATCH", body: patch });
    },
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: issueKey(id) });
      const previous = queryClient.getQueryData<IssueDetail>(issueKey(id));
      if (previous) {
        queryClient.setQueryData(issueKey(id), { ...previous, ...patch });
      }
      return { previous };
    },
    onError: (error, _patch, context) => {
      if (context?.previous) {
        queryClient.setQueryData(issueKey(id), context.previous);
      }
      toast.error(`Could not update issue: ${error.message}`);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: issueKey(id) });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: issuesKey(projectId) });
      }
    },
  });
}

export function useSubtasks(id: string | null) {
  return useQuery({
    enabled: Boolean(id),
    queryKey: subtasksKey(id ?? ""),
    queryFn: () => api<LinkedIssueRef[]>(`issues/${id}/subtasks`),
  });
}

export function useIssueLinks(id: string | null) {
  return useQuery({
    enabled: Boolean(id),
    queryKey: linksKey(id ?? ""),
    queryFn: () => api<IssueLinkWithIssues[]>(`issues/${id}/links`),
  });
}

export function useAddIssueLink(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      sourceId,
      targetId,
      type,
    }: {
      sourceId: string;
      targetId: string;
      type: IssueLinkType;
      createdBy?: string;
    }) => {
      await api(`issues/${id}/links`, { body: { sourceId, targetId, type } });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: linksKey(id) }),
    onError: (error) =>
      toast.error(
        error.message.includes("duplicate")
          ? "These issues are already linked."
          : `Could not link issues: ${error.message}`,
      ),
  });
}

export function useRemoveIssueLink(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (linkId: string) => {
      await api(`links/${linkId}`, { method: "DELETE" });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: linksKey(id) }),
    onError: (error) =>
      toast.error(`Could not remove link: ${error.message}`),
  });
}

export function useTimeEntries(id: string | null) {
  return useQuery({
    enabled: Boolean(id),
    queryKey: timeKey(id ?? ""),
    queryFn: () =>
      api<(TimeEntry & { user: { full_name: string } | null })[]>(`issues/${id}/time`),
  });
}

export function useAddTimeEntry(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      minutes,
      note,
    }: {
      minutes: number;
      note: string;
      userId?: string;
    }) => {
      await api(`issues/${id}/time`, { body: { minutes, note } });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: timeKey(id) }),
    onError: (error) => toast.error(`Could not log time: ${error.message}`),
  });
}

export function useDeleteIssueById() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id }: { id: string; projectId: string }) => {
      await api(`issues/${id}`, { method: "DELETE" });
    },
    onSuccess: (_data, { projectId }) => {
      queryClient.invalidateQueries({ queryKey: issuesKey(projectId) });
      toast.success("Issue deleted");
    },
    onError: (error) => toast.error(`Could not delete issue: ${error.message}`),
  });
}
