"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2 } from "lucide-react";

import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";

interface Preview {
  slack_user_name: string | null;
  team_name: string | null;
}

/** Confirms linking a Slack account to the signed-in ProjectFlow user. */
function LinkSlack() {
  const code = useSearchParams().get("code") ?? "";
  const [state, setState] = useState<"idle" | "saving" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: ["slack-link", code],
    queryFn: () => api<Preview>(`slack/link/${encodeURIComponent(code)}`),
    enabled: Boolean(code),
    retry: false,
  });

  async function confirm() {
    setState("saving");
    try {
      await api(`slack/link/${encodeURIComponent(code)}`, { method: "POST", body: {} });
      setState("done");
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  }

  const who = preview.data?.slack_user_name ? `@${preview.data.slack_user_name}` : "your Slack account";
  const team = preview.data?.team_name ? ` in ${preview.data.team_name}` : "";

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <Logo />
          <CardTitle className="mt-4">Connect Slack</CardTitle>
          <CardDescription>
            {state === "done"
              ? "Done. Go back to Slack and run the command again."
              : preview.isLoading
                ? "Checking the link…"
                : preview.error
                  ? (preview.error as Error).message
                  : !code
                    ? "This link is missing its code. Run /projectflow link in Slack for a new one."
                    : `Issues that ${who}${team} files from Slack will be created as you.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {state === "done" ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-green-600" /> Slack is connected to your account.
            </p>
          ) : (
            preview.data && (
              <div className="space-y-3">
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button onClick={confirm} disabled={state === "saving"}>
                  {state === "saving" && <Loader2 className="animate-spin" />}
                  Connect {who}
                </Button>
              </div>
            )
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function SlackLinkPage() {
  return (
    <Suspense>
      <LinkSlack />
    </Suspense>
  );
}
