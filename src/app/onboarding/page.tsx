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
import { api } from "@/lib/api";
import { slugify } from "@/lib/utils";

const RESERVED_SLUGS = new Set([
  "login",
  "register",
  "auth",
  "setup",
  "onboarding",
  "api",
  "slack",
  "settings",
  "admin",
  "invite",
]);

export default function OnboardingPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slugInput, setSlugInput] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [accepting, setAccepting] = useState<string | null>(null);

  // Derived until the user edits it by hand.
  const slug = slugTouched ? slugInput : slugify(name);

  const { data: invites } = useQuery({
    queryKey: ["my-invites"],
    queryFn: () =>
      api<
        {
          id: string;
          role: string;
          workspace: { id: string; name: string; slug: string } | null;
        }[]
      >("me/invites"),
  });

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanSlug = slugify(slug);

    if (!cleanSlug || RESERVED_SLUGS.has(cleanSlug)) {
      toast.error("Please pick a different workspace URL.");
      return;
    }

    setCreating(true);
    try {
      await api("workspaces", { body: { name: name.trim(), slug: cleanSlug } });
    } catch (error) {
      toast.error((error as Error).message);
      setCreating(false);
      return;
    }

    router.push(`/${cleanSlug}`);
    router.refresh();
  }

  async function handleAccept(inviteId: string, workspaceSlug?: string) {
    setAccepting(inviteId);
    try {
      await api(`invites/${inviteId}/accept`, { method: "POST" });
    } catch (error) {
      toast.error((error as Error).message);
      setAccepting(null);
      return;
    }
    router.push(workspaceSlug ? `/${workspaceSlug}` : "/");
    router.refresh();
  }

  async function handleSignOut() {
    await api("auth/logout", { method: "POST" });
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
                  /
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
