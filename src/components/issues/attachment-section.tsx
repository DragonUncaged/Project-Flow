"use client";

import { useRef } from "react";
import { FileText, Loader2, Paperclip, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  formatBytes,
  useAttachments,
  useDeleteAttachment,
  useUploadAttachment,
} from "@/hooks/use-extras";

export function AttachmentSection({
  issueId,
  canWrite,
  userId,
  isAdmin,
}: {
  issueId: string;
  canWrite: boolean;
  userId: string;
  isAdmin: boolean;
}) {
  const { data: files } = useAttachments(issueId);
  const upload = useUploadAttachment(issueId);
  const remove = useDeleteAttachment(issueId);
  const input = useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Attachments</h3>
        {canWrite && (
          <>
            <input
              ref={input}
              type="file"
              className="hidden"
              multiple
              onChange={(e) => {
                Array.from(e.target.files ?? []).forEach((file) => upload.mutate(file));
                e.target.value = "";
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              disabled={upload.isPending}
              onClick={() => input.current?.click()}
            >
              {upload.isPending ? <Loader2 className="animate-spin" /> : <Paperclip />}
              Attach
            </Button>
          </>
        )}
      </div>
      {files && files.length === 0 && (
        <p className="text-xs text-muted-foreground">No files yet.</p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {files?.map((file) => (
          <div key={file.id} className="group flex items-center gap-2 rounded-md border p-2 text-sm">
            {file.mime.startsWith("image/") && file.mime !== "image/svg+xml" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/attachments/${file.id}`}
                alt=""
                className="size-10 shrink-0 rounded object-cover"
              />
            ) : (
              <FileText className="size-5 shrink-0 text-muted-foreground" />
            )}
            <a
              href={`/api/attachments/${file.id}`}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 truncate hover:underline"
              title={file.filename}
            >
              {file.filename}
              <span className="block text-xs text-muted-foreground">{formatBytes(file.size)}</span>
            </a>
            {(file.uploader_id === userId || isAdmin) && (
              <Button
                variant="ghost"
                size="icon"
                className="size-6 opacity-0 group-hover:opacity-100"
                aria-label={`Remove ${file.filename}`}
                onClick={() => remove.mutate(file.id)}
              >
                <X className="size-3.5" />
              </Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
