"use client";

import { useEffect, useMemo } from "react";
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
import { createClient } from "@/lib/supabase/client";

type IssueInsert = Database["public"]["Tables"]["issues"]["Insert"];
type IssueUpdate = Database["public"]["Tables"]["issues"]["Update"];

/**
 * Both assignee and reporter reference profiles, so the FK constraint name
 * disambiguates the joins.
 */
const ISSUE_SELECT =
  "*, assignee:profiles!issues_assignee_id_fkey(*), reporter:profiles!issues_reporter_id_fkey(*)";

export const issuesKey = (projectId: string) => ["issues", projectId] as const;

export function useIssues(projectId: string, opts?: { enabled?: boolean }) {
  const supabase = useMemo(() => createClient(), []);

  return useQuery({
    enabled: (opts?.enabled ?? true) && Boolean(projectId),
    queryKey: issuesKey(projectId),
    queryFn: async (): Promise<IssueWithRelations[]> => {
      const { data, error } = await supabase
        .from("issues")
        .select(ISSUE_SELECT)
        .eq("project_id", projectId)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as unknown as IssueWithRelations[];
    },
  });
}

/** Live-update the issues cache whenever anyone changes this project. */
export function useIssuesRealtime(projectId: string) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!projectId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`issues-${projectId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "issues",
          filter: `project_id=eq.${projectId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: issuesKey(projectId) });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [projectId, queryClient]);
}

/** All issues in a workspace, with their project — dashboard & analytics. */
export function useWorkspaceIssues(workspaceId: string) {
  const supabase = useMemo(() => createClient(), []);

  return useQuery({
    queryKey: ["workspace-issues", workspaceId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("issues")
        .select(`${ISSUE_SELECT}, project:projects!inner(id, key, name, workspace_id)`)
        .eq("project.workspace_id", workspaceId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as unknown as (IssueWithRelations & {
        project: { id: string; key: string; name: string };
      })[];
    },
  });
}

export function useCreateIssue(projectId: string) {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async (input: Omit<IssueInsert, "project_id">) => {
      const { data, error } = await supabase
        .from("issues")
        .insert({ ...input, project_id: projectId })
        .select(ISSUE_SELECT)
        .single();
      if (error) throw error;
      return data as unknown as IssueWithRelations;
    },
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
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async ({ id, ...patch }: IssueUpdate & { id: string }) => {
      const { error } = await supabase.from("issues").update(patch).eq("id", id);
      if (error) throw error;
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
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("issues").delete().eq("id", id);
      if (error) throw error;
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
