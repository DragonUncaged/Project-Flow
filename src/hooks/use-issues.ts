"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import type {
  Database,
  IssueWithRelations,
} from "@/lib/database.types";
import { api } from "@/lib/api";
import { useLiveInvalidate } from "@/hooks/use-live";

type IssueInsert = Database["public"]["Tables"]["issues"]["Insert"];
type IssueUpdate = Database["public"]["Tables"]["issues"]["Update"];

export const issuesKey = (projectId: string) => ["issues", projectId] as const;

export function useIssues(projectId: string, opts?: { enabled?: boolean }) {
  return useQuery({
    enabled: (opts?.enabled ?? true) && Boolean(projectId),
    queryKey: issuesKey(projectId),
    queryFn: () => api<IssueWithRelations[]>(`projects/${projectId}/issues`),
  });
}

/** Live-update the issues cache whenever anyone changes this project. */
export function useIssuesRealtime(projectId: string) {
  useLiveInvalidate(projectId ? `project:${projectId}` : null, issuesKey(projectId));
}

/** All issues in a workspace, with their project — dashboard & analytics. */
export function useWorkspaceIssues(workspaceId: string) {
  return useQuery({
    queryKey: ["workspace-issues", workspaceId],
    queryFn: () =>
      api<
        (IssueWithRelations & {
          project: { id: string; key: string; name: string };
        })[]
      >(`workspaces/${workspaceId}/issues`),
  });
}

export function useCreateIssue(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<IssueInsert, "project_id">) =>
      api<IssueWithRelations>(`projects/${projectId}/issues`, { body: input }),
    onSuccess: (issue) => {
      queryClient.setQueryData<IssueWithRelations[]>(
        issuesKey(projectId),
        (old) => (old ? [issue, ...old] : [issue]),
      );
      queryClient.invalidateQueries({ queryKey: issuesKey(projectId) });
    },
    onError: (error) => toast.error(`Could not create issue: ${error.message}`),
  });
}

export function useUpdateIssue(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: IssueUpdate & { id: string }) => {
      await api(`issues/${id}`, { method: "PATCH", body: patch });
    },
    // Optimistic update so drag-and-drop and inline edits feel instant.
    onMutate: async ({ id, ...patch }) => {
      await queryClient.cancelQueries({ queryKey: issuesKey(projectId) });
      const previous = queryClient.getQueryData<IssueWithRelations[]>(
        issuesKey(projectId),
      );
      queryClient.setQueryData<IssueWithRelations[]>(
        issuesKey(projectId),
        (old) =>
          old?.map((issue) =>
            issue.id === id ? { ...issue, ...patch } : issue,
          ),
      );
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(issuesKey(projectId), context.previous);
      }
      toast.error(`Could not update issue: ${error.message}`);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: issuesKey(projectId) });
    },
  });
}

export function useDeleteIssue(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api(`issues/${id}`, { method: "DELETE" });
    },
    onSuccess: (_data, id) => {
      queryClient.setQueryData<IssueWithRelations[]>(
        issuesKey(projectId),
        (old) => old?.filter((issue) => issue.id !== id),
      );
      toast.success("Issue deleted");
    },
    onError: (error) => toast.error(`Could not delete issue: ${error.message}`),
  });
}
