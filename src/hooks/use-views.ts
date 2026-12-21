"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { IssueFilters } from "@/components/issues/issue-filters";
import { api } from "@/lib/api";

export interface SavedView {
  id: string;
  name: string;
  user_id: string;
  shared: boolean;
  filters: Partial<IssueFilters> & { projectId: string | null };
}

const viewsKey = (workspaceId: string) => ["views", workspaceId] as const;

export function useSavedViews(workspaceId: string) {
  return useQuery({
    queryKey: viewsKey(workspaceId),
    queryFn: () => api<SavedView[]>(`workspaces/${workspaceId}/views`),
  });
}

export function useSaveView(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; shared: boolean; filters: SavedView["filters"] }) =>
      api<SavedView>(`workspaces/${workspaceId}/views`, { body: input }),
    onSuccess: (view) => {
      queryClient.invalidateQueries({ queryKey: viewsKey(workspaceId) });
      toast.success(`Saved view “${view.name}”`);
    },
    onError: (error) => toast.error(error.message),
  });
}

export function useDeleteView(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`views/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: viewsKey(workspaceId) }),
    onError: (error) => toast.error(error.message),
  });
}
