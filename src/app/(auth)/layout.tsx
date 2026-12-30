import { redirect } from "next/navigation";
import { CheckCircle2 } from "lucide-react";

import { Logo, LogoMark } from "@/components/logo";
import { isSetupComplete } from "@/server/auth";
import { currentUser } from "@/server/session";

export const dynamic = "force-dynamic";

const FEATURES = [
  "Kanban boards with real-time collaboration",
  "Keyboard-first — every action has a shortcut",
  "Smart defaults that learn from your team",
  "Analytics that actually help you ship",
];

export default async function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!await isSetupComplete()) redirect("/setup");
  if (await currentUser()) redirect("/");

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Brand panel */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-900 p-10 text-white lg:flex">
        <div className="absolute -right-40 -top-40 size-[500px] rounded-full bg-white/10 blur-3xl" />
        <div className="absolute -bottom-52 -left-32 size-[420px] rounded-full bg-indigo-400/20 blur-3xl" />

        <div className="relative flex items-center gap-2">
          <LogoMark className="bg-white/15 backdrop-blur" />
          <span className="text-lg font-semibold tracking-tight">
            ProjectFlow
          </span>
        </div>

        <div className="relative space-y-8">
          <h1 className="max-w-md text-4xl font-bold leading-tight tracking-tight">
            Ship faster with the project tool built for speed.
          </h1>
          <ul className="space-y-3">
            {FEATURES.map((feature) => (
              <li key={feature} className="flex items-center gap-3 text-blue-100">
                <CheckCircle2 className="size-5 shrink-0 text-blue-200" />
                {feature}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-sm text-blue-200">
          Trusted by teams that outgrew spreadsheets — and Jira.
        </p>
      </div>

      {/* Form panel */}
      <div className="flex flex-col items-center justify-center px-6 py-12">
        <div className="mb-8 lg:hidden">
          <Logo />
        </div>
        <div className="w-full max-w-sm">{children}</div>
      </div>
    </div>
  );
}
