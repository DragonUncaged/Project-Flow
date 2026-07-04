"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUiStore } from "@/stores/ui-store";

const GROUPS: { title: string; shortcuts: [string, string][] }[] = [
  {
    title: "Global",
    shortcuts: [
      ["⌘K", "Command palette"],
      ["C", "New issue"],
      ["?", "This help"],
    ],
  },
  {
    title: "Navigation",
    shortcuts: [
      ["G D", "Dashboard"],
      ["G P", "Projects"],
      ["G A", "Analytics"],
      ["G M", "Members"],
      ["G B", "Board (in project)"],
      ["G L", "List (in project)"],
    ],
  },
  {
    title: "List view",
    shortcuts: [
      ["J / ↓", "Next issue"],
      ["K / ↑", "Previous issue"],
      ["↵ / O", "Open issue"],
    ],
  },
  {
    title: "Dialogs",
    shortcuts: [
      ["⌘↵", "Submit"],
      ["Esc", "Close"],
    ],
  },
];

export function ShortcutsHelpDialog() {
  const open = useUiStore((s) => s.shortcutsHelpOpen);
  const setOpen = useUiStore((s) => s.setShortcutsHelpOpen);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            ProjectFlow is designed to be driven from the keyboard.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 sm:grid-cols-2">
          {GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {group.title}
              </h3>
              <ul className="space-y-1.5">
                {group.shortcuts.map(([keys, label]) => (
                  <li
                    key={keys}
                    className="flex items-center justify-between gap-4 text-sm"
                  >
                    <span>{label}</span>
                    <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">
                      {keys}
                    </kbd>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
