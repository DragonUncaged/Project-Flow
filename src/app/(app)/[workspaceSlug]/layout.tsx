import { notFound, redirect } from "next/navigation";

import { AppShell } from "@/components/app-shell";
import { WorkspaceProvider } from "@/components/workspace-context";
import type {
  MemberWithProfile,
  Profile,
  Workspace,
} from "@/lib/database.types";
import { createClient } from "@/lib/supabase/server";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: workspace } = await supabase
    .from("workspaces")
    .select("*")
    .eq("slug", workspaceSlug)
    .maybeSingle();

  // RLS hides workspaces the user isn't a member of, so a miss means
  // either "doesn't exist" or "no access" — both are a 404 here.
  if (!workspace) notFound();

  const [profileRes, membershipRes, projectsRes, workspacesRes, membersRes] =
    await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).single(),
      supabase
        .from("workspace_members")
        .select("role")
        .eq("workspace_id", workspace.id)
        .eq("user_id", user.id)
        .single(),
      supabase
        .from("projects")
        .select("*")
        .eq("workspace_id", workspace.id)
        .eq("status", "active")
        .order("created_at", { ascending: true }),
      supabase
        .from("workspace_members")
        .select("workspace:workspaces(*)")
        .eq("user_id", user.id),
      supabase
        .from("workspace_members")
        .select("*, profile:profiles(*)")
        .eq("workspace_id", workspace.id)
        .order("joined_at", { ascending: true }),
    ]);

  if (!membershipRes.data || !profileRes.data) notFound();

  const workspaces = (workspacesRes.data ?? [])
    .map((row) => row.workspace)
    .filter((w): w is Workspace => w !== null);

  return (
    <WorkspaceProvider
      value={{
        workspace,
        role: membershipRes.data.role,
        profile: profileRes.data as Profile,
        projects: projectsRes.data ?? [],
        workspaces,
        members: (membersRes.data ?? []) as MemberWithProfile[],
      }}
    >
      <AppShell>{children}</AppShell>
    </WorkspaceProvider>
  );
}
