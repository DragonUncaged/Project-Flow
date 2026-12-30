"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  CircleUser,
  Eye,
  Home,
  Inbox,
  Layers,
  Plus,
  Settings,
  Lock,
  SquarePen,
  Users,
} from "lucide-react";

import { UserMenu } from "@/components/user-menu";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { useCanWrite, useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiStore } from "@/stores/ui-store";
import { useUnreadCount } from "@/hooks/use-extras";
import { useSavedViews } from "@/hooks/use-views";
import { cn } from "@/lib/utils";

export function AppSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { workspace, projects, profile } = useWorkspace();
  const { data: unread } = useUnreadCount(workspace.id, profile.id);
  const { data: savedViews } = useSavedViews(workspace.id);
  const canWrite = useCanWrite();
  const pathname = usePathname();
  const openCreateIssue = useUiStore((s) => s.openCreateIssue);

  const base = `/${workspace.slug}`;

  const nav = [
    { href: base, label: "Dashboard", icon: Home, exact: true },
    { href: `${base}/inbox`, label: "Inbox", icon: Inbox, count: unread?.unread ?? 0 },
    { href: `${base}/my-issues`, label: "My issues", icon: CircleUser },
    { href: `${base}/projects`, label: "Projects", icon: Layers },
    { href: `${base}/analytics`, label: "Analytics", icon: BarChart3 },
    { href: `${base}/members`, label: "Members", icon: Users },
    { href: `${base}/settings`, label: "Settings", icon: Settings },
  ];

  function isActive(href: string, exact?: boolean) {
    return exact ? pathname === href : pathname.startsWith(href);
  }

  return (
    <div className="flex h-full flex-col">
      <div className="p-3">
        <WorkspaceSwitcher />
      </div>

      {canWrite && (
        <div className="px-3 pb-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                className="w-full justify-start"
                onClick={() => {
                  openCreateIssue();
                  onNavigate?.();
                }}
              >
                <SquarePen />
                New issue
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              Press <kbd className="font-mono">C</kbd>
            </TooltipContent>
          </Tooltip>
        </div>
      )}

      <ScrollArea className="flex-1 px-3">
        <nav className="space-y-0.5">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
                isActive(item.href, item.exact) &&
                  "bg-sidebar-accent text-sidebar-foreground",
              )}
            >
              <item.icon className="size-4" />
              {item.label}
              {"count" in item && item.count ? (
                <span className="ml-auto rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                  {item.count > 99 ? "99+" : item.count}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>

        {savedViews && savedViews.length > 0 && (
          <div className="mt-6">
            <div className="px-2.5 pb-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Views
              </span>
            </div>
            <div className="space-y-0.5">
              {savedViews.map((view) => {
                const project = projects.find((p) => p.id === view.filters.projectId);
                if (!project) return null;
                return (
                  <Link
                    key={view.id}
                    href={`${base}/projects/${project.key}/list?view=${view.id}`}
                    onClick={onNavigate}
                    className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
                  >
                    <Eye className="size-4" />
                    <span className="truncate">{view.name}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-6">
          <div className="flex items-center justify-between px-2.5 pb-1.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Projects
            </span>
            {canWrite && (
              <Link
                href={`${base}/projects?new=1`}
                onClick={onNavigate}
                aria-label="New project"
                className="rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
              >
                <Plus className="size-3.5" />
              </Link>
            )}
          </div>
          <div className="space-y-0.5">
            {projects.length === 0 && (
              <p className="px-2.5 py-1.5 text-xs text-muted-foreground">
                No projects yet
              </p>
            )}
            {projects.map((project) => {
              const href = `${base}/projects/${project.key}`;
              return (
                <Link
                  key={project.id}
                  href={`${href}/board`}
                  onClick={onNavigate}
                  className={cn(
                    "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
                    pathname.startsWith(href) &&
                      "bg-sidebar-accent text-sidebar-foreground",
                  )}
                >
                  <span className="flex size-4 items-center justify-center rounded bg-primary/15 text-[9px] font-bold text-primary">
                    {project.key.slice(0, 2)}
                  </span>
                  <span className="truncate">{project.name}</span>
                  {project.visibility === "private" && (
                    <Lock className="ml-auto size-3 shrink-0 opacity-60" aria-label="Private project" />
                  )}
                </Link>
              );
            })}
          </div>
        </div>
      </ScrollArea>

      <div className="border-t p-3">
        <UserMenu />
      </div>
    </div>
  );
}
