import { create } from "zustand";

interface UiState {
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;

  createIssueOpen: boolean;
  createIssueProjectId: string | null;
  openCreateIssue: (projectId?: string) => void;
  setCreateIssueOpen: (open: boolean) => void;

  /** Issue currently shown in the detail sheet. */
  selectedIssueId: string | null;
  setSelectedIssueId: (id: string | null) => void;

  shortcutsHelpOpen: boolean;
  setShortcutsHelpOpen: (open: boolean) => void;
}

export const useUiStore = create<UiState>((set) => ({
  paletteOpen: false,
  setPaletteOpen: (open) => set({ paletteOpen: open }),

  createIssueOpen: false,
  createIssueProjectId: null,
  openCreateIssue: (projectId) =>
    set({ createIssueOpen: true, createIssueProjectId: projectId ?? null }),
  setCreateIssueOpen: (open) =>
    set((state) => ({
      createIssueOpen: open,
      createIssueProjectId: open ? state.createIssueProjectId : null,
    })),

  selectedIssueId: null,
  setSelectedIssueId: (id) => set({ selectedIssueId: id }),

  shortcutsHelpOpen: false,
  setShortcutsHelpOpen: (open) => set({ shortcutsHelpOpen: open }),
}));
