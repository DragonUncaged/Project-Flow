"use client";

import { createContext, useContext } from "react";

import type {
  MemberWithProfile,
  Profile,
  Project,
  Workspace,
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
