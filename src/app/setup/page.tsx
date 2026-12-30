import { redirect } from "next/navigation";

import { Logo } from "@/components/logo";
import { isSetupComplete } from "@/server/auth";

import { SetupForm } from "./setup-form";

export const dynamic = "force-dynamic";

/** First run only: creates the server's admin account and first workspace. */
export default async function SetupPage() {
  if (await isSetupComplete()) redirect("/login");

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 bg-muted/40 p-6">
      <Logo />
      <SetupForm />
    </div>
  );
}
