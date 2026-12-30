"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";

type SignupMode = "open" | "invite_only";

/** Server-wide settings, shown only to the instance admin. */
export function ServerAdminCard() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["admin-settings"],
    queryFn: () => api<{ signup_mode: SignupMode }>("admin/settings"),
  });

  async function changeMode(mode: SignupMode) {
    try {
      await api("admin/settings", { method: "PATCH", body: { signup_mode: mode } });
      queryClient.setQueryData(["admin-settings"], { signup_mode: mode });
      toast.success(mode === "open" ? "Anyone can now sign up" : "Sign-up is invite only");
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Server</CardTitle>
        <CardDescription>
          Settings for this whole ProjectFlow server. Only the server admin sees
          this.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="max-w-md space-y-2">
          <Label>Who can sign up</Label>
          <Select
            value={data?.signup_mode}
            onValueChange={(value) => changeMode(value as SignupMode)}
            disabled={!data}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Loading…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="invite_only">Only invited emails</SelectItem>
              <SelectItem value="open">Anyone who can reach this server</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label>Backups</Label>
          <p className="text-sm text-muted-foreground">
            When the server runs in Docker, a copy of the database is saved every
            night in the data volume (backups folder, newest 7 kept). You can also
            download one now. Attachments are not included.
          </p>
          <Button variant="outline" asChild>
            <a href="/api/admin/backup" download>
              <Download />
              Download backup
            </a>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
