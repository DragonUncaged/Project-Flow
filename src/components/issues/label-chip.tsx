"use client";

import { Badge } from "@/components/ui/badge";
import { useLabelColor } from "@/components/workspace-context";
import { cn } from "@/lib/utils";

/** A label with its workspace colour as a small dot. */
export function LabelChip({
  name,
  className,
  children,
}: {
  name: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const colorOf = useLabelColor();
  return (
    <Badge variant="secondary" className={cn("gap-1", className)}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: colorOf(name) }} />
      {name}
      {children}
    </Badge>
  );
}
