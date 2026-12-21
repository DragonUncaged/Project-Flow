"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import type { CommentWithAuthor } from "@/lib/database.types";
import { api } from "@/lib/api";
import { useLiveInvalidate } from "@/hooks/use-live";

const commentsKey = (issueId: string) => ["comments", issueId] as const;

export function useComments(issueId: string) {
  return useQuery({
    queryKey: commentsKey(issueId),
    queryFn: () => api<CommentWithAuthor[]>(`issues/${issueId}/comments`),
  });
}

export function useCommentsRealtime(issueId: string) {
  useLiveInvalidate(`comments:${issueId}`, commentsKey(issueId));
}

export function useAddComment(issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ body }: { body: string; authorId?: string }) => {
      await api(`issues/${issueId}/comments`, { body: { body } });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commentsKey(issueId) }),
    onError: (error) => toast.error(`Could not add comment: ${error.message}`),
  });
}

export function useUpdateComment(issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: string }) => {
      await api(`comments/${id}`, { method: "PATCH", body: { body } });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commentsKey(issueId) }),
    onError: (error) =>
      toast.error(`Could not update comment: ${error.message}`),
  });
}

export function useDeleteComment(issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api(`comments/${id}`, { method: "DELETE" });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commentsKey(issueId) }),
    onError: (error) =>
      toast.error(`Could not delete comment: ${error.message}`),
  });
}
