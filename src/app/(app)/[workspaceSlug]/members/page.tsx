"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, Loader2, Mail, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";

import {
  useIsAdmin,
  useWorkspace,
} from "@/components/workspace-context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { WorkspaceInvite, WorkspaceRole } from "@/lib/database.types";
import { api } from "@/lib/api";
import { initials, timeAgo } from "@/lib/utils";

const ASSIGNABLE_ROLES: Exclude<WorkspaceRole, "owner">[] = [
  "admin",
  "member",
  "viewer",
];

export default function MembersPage() {
  const { workspace, members, profile } = useWorkspace();
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<WorkspaceRole, "owner">>("member");
  const [inviting, setInviting] = useState(false);

  const { data: invites } = useQuery({
    enabled: isAdmin,
    queryKey: ["workspace-invites", workspace.id],
    queryFn: () => api<WorkspaceInvite[]>(`workspaces/${workspace.id}/invites`),
  });

  async function handleInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inviting) return;

    const cleanEmail = email.trim().toLowerCase();
    if (members.some((m) => m.profile?.email.toLowerCase() === cleanEmail)) {
      toast.error("That person is already a member.");
      return;
    }

    setInviting(true);
    let error: Error | null = null;
    try {
      await api(`workspaces/${workspace.id}/invites`, { body: { email: cleanEmail, role } });
    } catch (e) {
      error = e as Error;
    }

    if (error) {
      toast.error(error.message);
    } else {
      toast.success(
        `Invited ${cleanEmail}. Copy the invite link next to their email to send it.`,
      );
      setEmail("");
      queryClient.invalidateQueries({
        queryKey: ["workspace-invites", workspace.id],
      });
    }
    setInviting(false);
  }

  async function copyInviteLink(id: string) {
    const link = `${window.location.origin}/register?invite=${id}`;
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Invite link copied. Send it to them however you like.");
    } catch {
      toast.message(link);
    }
  }

  async function revokeInvite(id: string) {
    try {
      await api(`invites/${id}`, { method: "DELETE" });
    } catch (error) {
      toast.error((error as Error).message);
      return;
    }
    queryClient.invalidateQueries({
      queryKey: ["workspace-invites", workspace.id],
    });
  }

  async function changeRole(memberId: string, newRole: WorkspaceRole) {
    try {
      await api(`members/${memberId}`, { method: "PATCH", body: { role: newRole } });
    } catch (error) {
      toast.error((error as Error).message);
      return;
    }
    router.refresh();
  }

  async function removeMember(memberId: string) {
    try {
      await api(`members/${memberId}`, { method: "DELETE" });
    } catch (error) {
      toast.error((error as Error).message);
      return;
    }
    toast.success("Member removed");
    router.refresh();
  }

  return (
    <div className="flex-1 space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold">Members</h1>
        <p className="text-sm text-muted-foreground">
          {members.length} member{members.length === 1 ? "" : "s"} in{" "}
          {workspace.name}
        </p>
      </div>

      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <UserPlus className="size-4" />
              Invite someone
            </CardTitle>
            <CardDescription>
              They&apos;ll see the invitation when they sign in with this email
              address.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleInvite}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teammate@company.com"
                className="flex-1"
                required
              />
              <Select
                value={role}
                onValueChange={(v) =>
                  setRole(v as Exclude<WorkspaceRole, "owner">)
                }
              >
                <SelectTrigger className="w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ASSIGNABLE_ROLES.map((r) => (
                    <SelectItem key={r} value={r} className="capitalize">
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="submit" disabled={inviting || !email.trim()}>
                {inviting && <Loader2 className="animate-spin" />}
                Send invite
              </Button>
            </form>

            {invites && invites.length > 0 && (
              <div className="mt-4 space-y-2">
                <p className="text-sm font-medium">Pending invites</p>
                {invites.map((invite) => (
                  <div
                    key={invite.id}
                    className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
                  >
                    <Mail className="size-4 text-muted-foreground" />
                    <span>{invite.email}</span>
                    <Badge variant="secondary" className="capitalize">
                      {invite.role}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {timeAgo(invite.created_at)}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="ml-auto size-7 text-muted-foreground"
                      aria-label="Copy invite link"
                      title="Copy invite link"
                      onClick={() => copyInviteLink(invite.id)}
                    >
                      <Link2 className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground hover:text-destructive"
                      aria-label="Revoke invite"
                      onClick={() => revokeInvite(invite.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="space-y-2">
        {members.map((member) => {
          const isSelf = member.user_id === profile.id;
          const canManage = isAdmin && !isSelf && member.role !== "owner";
          return (
            <div
              key={member.id}
              className="flex items-center gap-3 rounded-lg border px-4 py-3"
            >
              <Avatar className="size-8">
                <AvatarImage src={member.profile?.avatar_url ?? undefined} />
                <AvatarFallback className="text-xs">
                  {initials(member.profile?.full_name ?? "?")}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {member.profile?.full_name ?? "Unknown"}
                  {isSelf && (
                    <span className="ml-1.5 text-xs text-muted-foreground">
                      (you)
                    </span>
                  )}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {member.profile?.email}
                </p>
              </div>

              {canManage ? (
                <Select
                  value={member.role}
                  onValueChange={(v) => changeRole(member.id, v as WorkspaceRole)}
                >
                  <SelectTrigger size="sm" className="w-28 capitalize">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ASSIGNABLE_ROLES.map((r) => (
                      <SelectItem key={r} value={r} className="capitalize">
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Badge variant="secondary" className="capitalize">
                  {member.role}
                </Badge>
              )}

              {canManage && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 text-muted-foreground hover:text-destructive"
                  aria-label={`Remove ${member.profile?.full_name}`}
                  onClick={() => removeMember(member.id)}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
