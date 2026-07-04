"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

import { useCanWrite, useWorkspace } from "@/components/workspace-context";
import { useUiStore } from "@/stores/ui-store";

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

function hasOpenOverlay() {
  return Boolean(
    document.querySelector(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    ),
  );
}

/**
 * Workspace-wide keyboard shortcuts:
 *   ⌘K  command palette      C    new issue      ?  shortcut help
 *   G D dashboard            G P  projects       G A analytics
 *   G B current project board                    G L current project list
 */
export function GlobalShortcuts() {
  const router = useRouter();
  const pathname = usePathname();
  const { workspace, projects } = useWorkspace();
  const canWrite = useCanWrite();

  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen);
  const openCreateIssue = useUiStore((s) => s.openCreateIssue);
  const setShortcutsHelpOpen = useUiStore((s) => s.setShortcutsHelpOpen);

  const pendingG = useRef(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // ⌘K / Ctrl+K works everywhere, even while typing.
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(!useUiStore.getState().paletteOpen);
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || hasOpenOverlay()) {
        pendingG.current = false;
        return;
      }

      const base = `/${workspace.slug}`;
      const key = event.key.toLowerCase();

      if (pendingG.current) {
        pendingG.current = false;
        if (pendingTimer.current) clearTimeout(pendingTimer.current);

        const currentProject = projects.find((p) =>
          pathname.includes(`/projects/${p.key}`),
        );

        const destinations: Record<string, string | undefined> = {
          d: base,
          p: `${base}/projects`,
          a: `${base}/analytics`,
          m: `${base}/members`,
          b: currentProject
            ? `${base}/projects/${currentProject.key}/board`
            : undefined,
          l: currentProject
            ? `${base}/projects/${currentProject.key}/list`
            : undefined,
        };

        const destination = destinations[key];
        if (destination) {
          event.preventDefault();
          router.push(destination);
        }
        return;
      }

      if (key === "g") {
        pendingG.current = true;
        if (pendingTimer.current) clearTimeout(pendingTimer.current);
        pendingTimer.current = setTimeout(() => {
          pendingG.current = false;
        }, 800);
        return;
      }

      if (key === "c" && canWrite) {
        event.preventDefault();
        openCreateIssue();
        return;
      }

      if (event.key === "?") {
        event.preventDefault();
        setShortcutsHelpOpen(true);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    router,
    pathname,
    workspace.slug,
    projects,
    canWrite,
    setPaletteOpen,
    openCreateIssue,
    setShortcutsHelpOpen,
  ]);

  return null;
}
