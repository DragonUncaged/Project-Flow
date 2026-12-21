"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { useLiveInvalidate } from "@/hooks/use-live";

export interface Attachment {
  id: string;
  issue_id: string;
  uploader_id: string;
  filename: string;
  mime: string;
  size: number;
  created_at: string;
}

const attachmentsKey = (id: string) => ["attachments", id] as const;

export function useAttachments(issueId: string) {
  useLiveInvalidate(`issue:${issueId}`, attachmentsKey(issueId));
  return useQuery({
    queryKey: attachmentsKey(issueId),
    queryFn: () => api<Attachment[]>(`issues/${issueId}/attachments`),
  });
}

export function useUploadAttachment(issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(`/api/issues/${issueId}/attachments`, {
        method: "POST",
        body: form,
        credentials: "same-origin",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? `Upload failed (${response.status})`);
      return data as Attachment;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: attachmentsKey(issueId) }),
    onError: (error) => toast.error(error.message),
  });
}

export function useDeleteAttachment(issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`attachments/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: attachmentsKey(issueId) }),
    onError: (error) => toast.error(error.message),
  });
}

const subscriptionKey = (id: string) => ["subscription", id] as const;

export function useSubscription(issueId: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: subscriptionKey(issueId),
    queryFn: () => api<{ subscribed: boolean }>(`issues/${issueId}/subscription`),
  });
  const toggle = useMutation({
    mutationFn: (subscribed: boolean) =>
      api<{ subscribed: boolean }>(`issues/${issueId}/subscription`, {
        method: "PATCH",
        body: { subscribed },
      }),
    onSuccess: (data) => queryClient.setQueryData(subscriptionKey(issueId), data),
    onError: (error) => toast.error(error.message),
  });
  return { subscribed: query.data?.subscribed ?? false, loaded: query.isSuccess, toggle };
}

export interface InboxItem {
  id: string;
  kind: "assigned" | "mentioned" | "commented" | "status_changed";
  data: { preview?: string; from?: string; to?: string };
  read_at: string | null;
  created_at: string;
  actor: { id: string; full_name: string; avatar_url: string | null } | null;
  issue: { id: string; title: string; number: number; project_key: string; project_id: string } | null;
}

export function useUnreadCount(workspaceId: string, userId: string) {
  useLiveInvalidate(`inbox:${userId}`, ["inbox-unread", workspaceId]);
  return useQuery({
    queryKey: ["inbox-unread", workspaceId],
    queryFn: () => api<{ unread: number }>(`workspaces/${workspaceId}/inbox/unread`),
    refetchInterval: 120_000,
  });
}

export function useInbox(workspaceId: string, userId: string) {
  useLiveInvalidate(`inbox:${userId}`, ["inbox", workspaceId]);
  return useQuery({
    queryKey: ["inbox", workspaceId],
    queryFn: () => api<InboxItem[]>(`workspaces/${workspaceId}/inbox`),
  });
}

export function useMarkRead(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[] | "all") =>
      api<{ unread: number }>(`workspaces/${workspaceId}/inbox/read`, { body: { ids } }),
    onSuccess: (data) => {
      queryClient.setQueryData(["inbox-unread", workspaceId], data);
      queryClient.invalidateQueries({ queryKey: ["inbox", workspaceId] });
    },
  });
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
