"use client";

import { useState } from "react";
import { Menu } from "lucide-react";

import { AppSidebar } from "@/components/app-sidebar";
import { CommandPalette } from "@/components/command-palette";
import { GlobalShortcuts } from "@/components/global-shortcuts";
import { IssueCreateDialog } from "@/components/issues/issue-create-dialog";
import { IssueDetailSheet } from "@/components/issues/issue-detail-sheet";
import { Logo } from "@/components/logo";
import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  return (
    <div className="flex min-h-screen w-full">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r bg-sidebar md:block">
        <AppSidebar />
      </aside>

      {/* Mobile nav */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <AppSidebar onNavigate={() => setMobileNavOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile header */}
        <header className="flex h-14 items-center gap-2 border-b px-4 md:hidden">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation"
          >
            <Menu />
          </Button>
          <Logo />
        </header>

        <main className="flex min-w-0 flex-1 flex-col">{children}</main>
      </div>

      {/* Workspace-wide overlays */}
      <CommandPalette />
      <GlobalShortcuts />
      <IssueCreateDialog />
      <IssueDetailSheet />
      <ShortcutsHelpDialog />
    </div>
  );
}
