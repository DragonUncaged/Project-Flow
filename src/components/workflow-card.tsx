"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ListChecks, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { StatusIcon } from "@/components/issues/field-icons";
import { useWorkspace } from "@/components/workspace-context";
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
import { api } from "@/lib/api";
import { STATUS_CATEGORIES, type StatusCategory } from "@/lib/constants";

/** Workspace admins edit each project's workflow: its statuses and their order. */
export function WorkflowCard() {
  const { projects, statuses } = useWorkspace();
  const router = useRouter();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const list = statuses[projectId] ?? [];
  const [name, setName] = useState("");
  const [category, setCategory] = useState<StatusCategory>("started");
  const [color, setColor] = useState("#3B82F6");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState("");

  async function run(action: () => Promise<unknown>, done?: string) {
    try {
      await action();
      if (done) toast.success(done);
      router.refresh();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    // Place it just past its neighbour.
    const neighbour = list[target];
    const beyond = list[target + direction];
    const position = beyond ? (neighbour.position + beyond.position) / 2 : neighbour.position + direction;
    run(() => api(`statuses/${list[index].id}`, { method: "PATCH", body: { position } }));
  }

  if (projects.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ListChecks className="size-4" /> Workflow
        </CardTitle>
        <CardDescription>
          Each project has its own statuses, shown as board columns in this
          order. Completed and canceled statuses count as closed.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Select value={projectId} onValueChange={setProjectId}>
          <SelectTrigger className="w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="divide-y rounded-md border text-sm">
          {list.map((status, index) => (
            <div key={status.id} className="space-y-2 p-2">
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={`Colour for ${status.name}`}
                  className="size-6 cursor-pointer rounded border-0 bg-transparent p-0"
                  defaultValue={status.color}
                  onBlur={(e) =>
                    e.target.value.toUpperCase() !== status.color &&
                    run(() => api(`statuses/${status.id}`, { method: "PATCH", body: { color: e.target.value } }))
                  }
                />
                <StatusIcon status={status.key} />
                <Input
                  className="h-8 max-w-48"
                  defaultValue={status.name}
                  maxLength={40}
                  aria-label="Status name"
                  onBlur={(e) =>
                    e.target.value.trim() &&
                    e.target.value.trim() !== status.name &&
                    run(() => api(`statuses/${status.id}`, { method: "PATCH", body: { name: e.target.value } }), "Renamed")
                  }
                />
                <Select
                  value={status.category}
                  onValueChange={(v) =>
                    run(() => api(`statuses/${status.id}`, { method: "PATCH", body: { category: v } }))
                  }
                >
                  <SelectTrigger className="h-8 w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_CATEGORIES.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <code className="hidden text-xs text-muted-foreground md:inline">{status.key}</code>
                <div className="ml-auto flex items-center">
                  <Button variant="ghost" size="icon" className="size-7" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}>
                    <ArrowUp className="size-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-7" aria-label="Move down" disabled={index === list.length - 1} onClick={() => move(index, 1)}>
                    <ArrowDown className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Delete ${status.name}`}
                    disabled={list.length <= 1}
                    onClick={() => {
                      setDeleting(status.id);
                      setMoveTo(list.find((s) => s.id !== status.id)?.key ?? "");
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
              {deleting === status.id && (
                <div className="flex flex-wrap items-center gap-2 rounded bg-muted/50 p-2">
                  <span>Move its issues to</span>
                  <Select value={moveTo} onValueChange={setMoveTo}>
                    <SelectTrigger className="h-8 w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {list
                        .filter((s) => s.id !== status.id)
                        .map((s) => (
                          <SelectItem key={s.id} value={s.key}>
                            {s.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() =>
                      run(
                        () => api(`statuses/${status.id}?move_to=${encodeURIComponent(moveTo)}`, { method: "DELETE" }),
                        `Deleted ${status.name}`,
                      ).then(() => setDeleting(null))
                    }
                  >
                    Delete status
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDeleting(null)}>
                    Cancel
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>

        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            run(
              () => api(`projects/${projectId}/statuses`, { body: { name, category, color } }),
              `Added ${name.trim()}`,
            ).then(() => setName(""));
          }}
        >
          <input
            type="color"
            aria-label="Colour"
            className="size-8 cursor-pointer rounded border-0 bg-transparent p-0"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
          <Input className="h-8 w-48" placeholder="New status, e.g. QA" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <Select value={category} onValueChange={(v) => setCategory(v as StatusCategory)}>
            <SelectTrigger className="h-8 w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_CATEGORIES.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" size="sm" disabled={!name.trim()}>
            Add status
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
