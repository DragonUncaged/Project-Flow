import { notFound, redirect } from "next/navigation";

import { AppShell } from "@/components/app-shell";
import { WorkspaceProvider } from "@/components/workspace-context";
import { currentUser } from "@/server/session";
import { loadWorkspaceContext } from "@/server/workspaces";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  const user = await currentUser();
  if (!user) redirect("/login");

  // A workspace the user isn't a member of looks the same as one that
  // doesn't exist: both are a 404.
  const context = await loadWorkspaceContext(user, workspaceSlug);
  if (!context) notFound();

  return (
    <WorkspaceProvider value={context}>
      <AppShell>{children}</AppShell>
    </WorkspaceProvider>
  );
}
