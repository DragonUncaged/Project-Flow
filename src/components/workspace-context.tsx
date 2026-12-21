"use client";

import { createContext, useCallback, useContext, useMemo } from "react";

import { STATUSES, isClosedCategory, statusMeta, type StatusCategory, type StatusInfo } from "@/lib/constants";

import type {
  MemberWithProfile,
  Profile,
  Project,
  Workspace,
  WorkspaceLabel,
  WorkspaceRole,
} from "@/lib/database.types";

export interface WorkspaceContextValue {
  workspace: Workspace;
  role: WorkspaceRole;
  profile: Profile;
  projects: Project[];
  /** All workspaces the user belongs to (for the switcher). */
  workspaces: Workspace[];
  members: MemberWithProfile[];
  /** Can manage the whole server (sign-up rules, backups). */
  isInstanceAdmin: boolean;
  /** Workspace labels and their colours. */
  labels: WorkspaceLabel[];
  /** Each project's own workflow, by project id. */
  statuses: Record<
    string,
    { id: string; key: string; name: string; category: StatusCategory; color: string; position: number }[]
  >;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({
  value,
  children,
}: {
  value: WorkspaceContextValue;
  children: React.ReactNode;
}) {
  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider");
  }
  return context;
}

/** Whether the current member can create/edit content (not a viewer). */
export function useCanWrite() {
  const { role } = useWorkspace();
  return role !== "viewer";
}

/** Whether the current member can administer the workspace. */
export function useIsAdmin() {
  const { role } = useWorkspace();
  return role === "owner" || role === "admin";
}

const toInfo = (s: { key: string; name: string; category: StatusCategory; color: string }): StatusInfo => ({
  value: s.key,
  label: s.name,
  category: s.category,
  hex: s.color,
});

/** A project's workflow, in board order (the default workflow if unknown). */
export function useProjectStatuses(projectId: string | null | undefined): StatusInfo[] {
  const { statuses } = useWorkspace();
  return useMemo(() => {
    const list = projectId ? statuses[projectId] : undefined;
    return list && list.length ? list.map(toInfo) : STATUSES;
  }, [statuses, projectId]);
}

/** Look up any status key used in this workspace. */
export function useStatusLookup() {
  const { statuses } = useWorkspace();
  const map = useMemo(() => {
    const byKey = new Map<string, StatusInfo>();
    for (const list of Object.values(statuses)) {
      for (const s of list) if (!byKey.has(s.key)) byKey.set(s.key, toInfo(s));
    }
    return byKey;
  }, [statuses]);
  return useCallback((key: string) => map.get(key) ?? statusMeta(key), [map]);
}

/** True for statuses in the completed or canceled categories. */
export function useIsClosed() {
  const lookup = useStatusLookup();
  return useCallback((key: string) => isClosedCategory(lookup(key).category), [lookup]);
}

/** Every distinct status in the workspace, for charts and filters. */
export function useAllStatuses(): StatusInfo[] {
  const { statuses } = useWorkspace();
  return useMemo(() => {
    const seen = new Map<string, StatusInfo>();
    for (const list of Object.values(statuses)) for (const s of list) if (!seen.has(s.key)) seen.set(s.key, toInfo(s));
    return seen.size ? [...seen.values()] : STATUSES;
  }, [statuses]);
}

/** Colour of a label by name (grey for one not in the workspace list yet). */
export function useLabelColor() {
  const { labels } = useWorkspace();
  const map = useMemo(() => new Map(labels.map((l) => [l.name, l.color])), [labels]);
  return useCallback((name: string) => map.get(name) ?? "#9A9A96", [map]);
}
