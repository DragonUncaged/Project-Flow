"use client";

import { useEffect, useMemo } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import type { CommentWithAuthor } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/client";

const commentsKey = (issueId: string) => ["comments", issueId] as const;

export function useComments(issueId: string) {
  const supabase = useMemo(() => createClient(), []);

  return useQuery({
    queryKey: commentsKey(issueId),
    queryFn: async (): Promise<CommentWithAuthor[]> => {
      const { data, error } = await supabase
        .from("comments")
        .select("*, author:profiles(*)")
        .eq("issue_id", issueId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as unknown as CommentWithAuthor[];
    },
  });
}

export function useCommentsRealtime(issueId: string) {
  const queryClient = useQueryClient();

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`comments-${issueId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "comments",
          filter: `issue_id=eq.${issueId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: commentsKey(issueId) });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [issueId, queryClient]);
}

export function useAddComment(issueId: string) {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async ({ body, authorId }: { body: string; authorId: string }) => {
      const { error } = await supabase
        .from("comments")
        .insert({ issue_id: issueId, author_id: authorId, body });
      if (error) throw error;
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commentsKey(issueId) }),
    onError: (error) => toast.error(`Could not add comment: ${error.message}`),
  });
}

export function useUpdateComment(issueId: string) {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: string }) => {
      const { error } = await supabase
        .from("comments")
        .update({ body, edited: true })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commentsKey(issueId) }),
    onError: (error) =>
      toast.error(`Could not update comment: ${error.message}`),
  });
}

export function useDeleteComment(issueId: string) {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("comments").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commentsKey(issueId) }),
    onError: (error) =>
      toast.error(`Could not delete comment: ${error.message}`),
  });
}
