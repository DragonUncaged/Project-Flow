import { AlertTriangle } from "lucide-react";

import { Logo } from "@/components/logo";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function SetupPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 bg-muted/40 p-6">
      <Logo />
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="size-5 text-amber-500" />
            Supabase credentials missing
          </CardTitle>
          <CardDescription>
            ProjectFlow needs your Supabase anon key before it can start.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              Open your{" "}
              <a
                className="font-medium text-primary underline"
                href="https://supabase.com/dashboard/project/lgzxlojaoldyyfsmblio/settings/api"
                target="_blank"
                rel="noreferrer"
              >
                Supabase project&apos;s API settings
              </a>
              .
            </li>
            <li>
              Copy the <code className="rounded bg-muted px-1.5 py-0.5">anon / public</code>{" "}
              key.
            </li>
            <li>
              Paste it into <code className="rounded bg-muted px-1.5 py-0.5">.env.local</code>{" "}
              as{" "}
              <code className="rounded bg-muted px-1.5 py-0.5">
                NEXT_PUBLIC_SUPABASE_ANON_KEY
              </code>
              .
            </li>
            <li>Restart the dev server.</li>
          </ol>
          <p className="text-muted-foreground">
            Also run the SQL in{" "}
            <code className="rounded bg-muted px-1.5 py-0.5">
              supabase/migrations/
            </code>{" "}
            against the project (dashboard SQL editor or Supabase MCP) if you
            haven&apos;t yet.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
