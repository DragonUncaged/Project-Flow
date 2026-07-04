import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";

/**
 * Entry point: send the user to their most recent workspace, or to
 * onboarding when they don't belong to one yet.
 */
export default async function RootPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: membership } = await supabase
    .from("workspace_members")
    .select("workspace:workspaces(slug)")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const slug = membership?.workspace?.slug;
  redirect(slug ? `/${slug}` : "/onboarding");
}
