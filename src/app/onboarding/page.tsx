"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2, LogOut, Mail } from "lucide-react";
import { toast } from "sonner";

import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { createClient } from "@/lib/supabase/client";
import { slugify } from "@/lib/utils";

const RESERVED_SLUGS = new Set([
  "login",
  "register",
  "auth",
  "setup",
  "onboarding",
  "api",
  "settings",
]);

export default function OnboardingPage() {
  const router = useRouter();
  const supabase = createClient();
  const [name, setName] = useState("");
  const [slugInput, setSlugInput] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [accepting, setAccepting] = useState<string | null>(null);

  // Derived until the user edits it by hand.
  const slug = slugTouched ? slugInput : slugify(name);

  const { data: invites } = useQuery({
    queryKey: ["my-invites"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("workspace_invites")
        .select("id, role, workspace:workspaces(id, name, slug)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanSlug = slugify(slug);

    if (!cleanSlug || RESERVED_SLUGS.has(cleanSlug)) {
      toast.error("Please pick a different workspace URL.");
      return;
    }

    setCreating(true);
    const { error } = await supabase.rpc("create_workspace", {
      p_name: name.trim(),
      p_slug: cleanSlug,
    });

    if (error) {
      toast.error(
        error.message.includes("duplicate")
          ? "That workspace URL is already taken."
          : error.message,
      );
      setCreating(false);
      return;
    }

    router.push(`/${cleanSlug}`);
    router.refresh();
  }

  async function handleAccept(inviteId: string, workspaceSlug?: string) {
    setAccepting(inviteId);
    const { error } = await supabase.rpc("accept_workspace_invite", {
      p_invite_id: inviteId,
    });
    if (error) {
      toast.error(error.message);
      setAccepting(null);
      return;
    }
    router.push(workspaceSlug ? `/${workspaceSlug}` : "/");
    router.refresh();
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 bg-muted/40 p-6">
      <Logo />

      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Create your workspace</CardTitle>
          <CardDescription>
            A workspace is where your team&apos;s projects live.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {invites && invites.length > 0 && (
            <>
              <div className="space-y-3">
                <p className="text-sm font-medium">Pending invitations</p>
                {invites.map((invite) => (
                  <div
                    key={invite.id}
                    className="flex items-center justify-between rounded-lg border p-3"
                  >
                    <div className="flex items-center gap-2 text-sm">
                      <Mail className="size-4 text-muted-foreground" />
                      <span className="font-medium">
                        {invite.workspace?.name ?? "Workspace"}
                      </span>
                      <span className="text-muted-foreground">
                        as {invite.role}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={accepting === invite.id}
                      onClick={() =>
                        handleAccept(invite.id, invite.workspace?.slug)
                      }
                    >
                      {accepting === invite.id && (
                        <Loader2 className="animate-spin" />
                      )}
                      Join
                    </Button>
                  </div>
                ))}
              </div>
              <Separator />
            </>
          )}

          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ws-name">Workspace name</Label>
              <Input
                id="ws-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Acme Inc"
                maxLength={100}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ws-slug">Workspace URL</Label>
              <div className="flex items-center gap-1.5">
                <span className="text-sm text-muted-foreground">
                  projectflow.app/
                </span>
                <Input
                  id="ws-slug"
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlugInput(e.target.value);
                  }}
                  placeholder="acme"
                  required
                />
              </div>
            </div>
            <Button type="submit" className="w-full" disabled={creating}>
              {creating && <Loader2 className="animate-spin" />}
              Create workspace
            </Button>
          </form>
        </CardContent>
      </Card>

      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={handleSignOut}
      >
        <LogOut />
        Sign out
      </Button>
    </div>
  );
}
