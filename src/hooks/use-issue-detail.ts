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
  Issue,
  IssueLinkType,
  IssueWithRelations,
  TimeEntry,
} from "@/lib/database.types";
import { createClient } from "@/lib/supabase/client";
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
  const supabase = useMemo(() => createClient(), []);

  return useQuery({
    enabled: Boolean(id),
    queryKey: issueKey(id ?? ""),
    queryFn: async (): Promise<IssueDetail> => {
      const { data, error } = await supabase
        .from("issues")
        .select(
          "*, assignee:profiles!issues_assignee_id_fkey(*), reporter:profiles!issues_reporter_id_fkey(*), project:projects(id, key, name, workspace_id)",
        )
        .eq("id", id!)
        .single();
      if (error) throw error;
      return data as unknown as IssueDetail;
    },
  });
}

/** Keep the open issue in sync with edits made by anyone. */
export function useIssueRealtime(id: string | null) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!id) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`issue-${id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "issues", filter: `id=eq.${id}` },
        () => {
          queryClient.invalidateQueries({ queryKey: issueKey(id) });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [id, queryClient]);
}

export function usePatchIssue(id: string, projectId: string | undefined) {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async (patch: IssueUpdate) => {
      const { error } = await supabase.from("issues").update(patch).eq("id", id);
      if (error) throw error;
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
  const supabase = useMemo(() => createClient(), []);

  return useQuery({
    enabled: Boolean(id),
    queryKey: subtasksKey(id ?? ""),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("issues")
        .select("id, title, number, status, project_id")
        .eq("parent_id", id!)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as LinkedIssueRef[];
    },
  });
}

export function useIssueLinks(id: string | null) {
  const supabase = useMemo(() => createClient(), []);

  return useQuery({
    enabled: Boolean(id),
    queryKey: linksKey(id ?? ""),
    queryFn: async (): Promise<IssueLinkWithIssues[]> => {
      const { data, error } = await supabase
        .from("issue_links")
        .select(
          "id, source_issue_id, target_issue_id, link_type, source:issues!issue_links_source_issue_id_fkey(id, title, number, status, project_id), target:issues!issue_links_target_issue_id_fkey(id, title, number, status, project_id)",
        )
        .or(`source_issue_id.eq.${id},target_issue_id.eq.${id}`);
      if (error) throw error;
      return data as unknown as IssueLinkWithIssues[];
    },
  });
}

export function useAddIssueLink(id: string) {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async ({
      sourceId,
      targetId,
      type,
      createdBy,
    }: {
      sourceId: string;
      targetId: string;
      type: IssueLinkType;
      createdBy: string;
    }) => {
      const { error } = await supabase.from("issue_links").insert({
        source_issue_id: sourceId,
        target_issue_id: targetId,
        link_type: type,
        created_by: createdBy,
      });
      if (error) throw error;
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
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async (linkId: string) => {
      const { error } = await supabase
        .from("issue_links")
        .delete()
        .eq("id", linkId);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: linksKey(id) }),
    onError: (error) =>
      toast.error(`Could not remove link: ${error.message}`),
  });
}

export function useTimeEntries(id: string | null) {
  const supabase = useMemo(() => createClient(), []);

  return useQuery({
    enabled: Boolean(id),
    queryKey: timeKey(id ?? ""),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_entries")
        .select("*, user:profiles(full_name)")
        .eq("issue_id", id!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as unknown as (TimeEntry & {
        user: { full_name: string } | null;
      })[];
    },
  });
}

export function useAddTimeEntry(id: string) {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async ({
      minutes,
      note,
      userId,
    }: {
      minutes: number;
      note: string;
      userId: string;
    }) => {
      const { error } = await supabase.from("time_entries").insert({
        issue_id: id,
        user_id: userId,
        minutes,
        note: note || null,
      });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: timeKey(id) }),
    onError: (error) => toast.error(`Could not log time: ${error.message}`),
  });
}

export function useDeleteIssueById() {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async ({ id }: { id: string; projectId: string }) => {
      const { error } = await supabase.from("issues").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_data, { projectId }) => {
      queryClient.invalidateQueries({ queryKey: issuesKey(projectId) });
      toast.success("Issue deleted");
    },
    onError: (error) => toast.error(`Could not delete issue: ${error.message}`),
  });
}
