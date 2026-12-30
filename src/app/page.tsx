import { redirect } from "next/navigation";

import { isSetupComplete } from "@/server/auth";
import { currentUser } from "@/server/session";
import { latestWorkspaceSlug } from "@/server/workspaces";

export const dynamic = "force-dynamic";

/**
 * Entry point: first run goes to setup; otherwise send the user to their
 * most recent workspace, or to onboarding when they don't belong to one yet.
 */
export default async function RootPage() {
  if (!await isSetupComplete()) redirect("/setup");
  const user = await currentUser();
  if (!user) redirect("/login");
  const slug = await latestWorkspaceSlug(user.id);
  redirect(slug ? `/${slug}` : "/onboarding");
}
