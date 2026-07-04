"use client";

import { useState } from "react";
import { Loader2, Pencil, SendHorizontal, Trash2 } from "lucide-react";

import { useCanWrite, useWorkspace } from "@/components/workspace-context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  useAddComment,
  useComments,
  useCommentsRealtime,
  useDeleteComment,
  useUpdateComment,
} from "@/hooks/use-comments";
import type { CommentWithAuthor } from "@/lib/database.types";
import { initials, timeAgo } from "@/lib/utils";

function CommentItem({
  comment,
  issueId,
  canEdit,
}: {
  comment: CommentWithAuthor;
  issueId: string;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const updateComment = useUpdateComment(issueId);
  const deleteComment = useDeleteComment(issueId);

  return (
    <div className="group flex gap-3">
      <Avatar className="mt-0.5 size-7">
        <AvatarImage src={comment.author?.avatar_url ?? undefined} />
        <AvatarFallback className="text-[10px]">
          {initials(comment.author?.full_name ?? "?")}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">
            {comment.author?.full_name ?? "Unknown"}
          </span>
          <span className="text-xs text-muted-foreground">
            {timeAgo(comment.created_at)}
            {comment.edited && " · edited"}
          </span>
          {canEdit && !editing && (
            <span className="ml-auto hidden gap-1 group-hover:flex">
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label="Edit comment"
                onClick={() => {
                  setDraft(comment.body);
                  setEditing(true);
                }}
              >
                <Pencil className="size-3" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 text-destructive"
                aria-label="Delete comment"
                onClick={() => deleteComment.mutate(comment.id)}
              >
                <Trash2 className="size-3" />
              </Button>
            </span>
          )}
        </div>
        {editing ? (
          <div className="mt-1 space-y-2">
            <Textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="min-h-16"
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={!draft.trim() || updateComment.isPending}
                onClick={() =>
                  updateComment.mutate(
                    { id: comment.id, body: draft.trim() },
                    { onSuccess: () => setEditing(false) },
                  )
                }
              >
                Save
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-0.5 whitespace-pre-wrap text-sm text-foreground/90">
            {comment.body}
          </p>
        )}
      </div>
    </div>
  );
}

export function CommentSection({ issueId }: { issueId: string }) {
  const { profile } = useWorkspace();
  const canWrite = useCanWrite();
  const { data: comments, isLoading } = useComments(issueId);
  useCommentsRealtime(issueId);
  const addComment = useAddComment(issueId);
  const [draft, setDraft] = useState("");

  function submit() {
    const body = draft.trim();
    if (!body || addComment.isPending) return;
    addComment.mutate(
      { body, authorId: profile.id },
      { onSuccess: () => setDraft("") },
    );
  }

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold">
        Comments{" "}
        {comments && comments.length > 0 && (
          <span className="text-muted-foreground">({comments.length})</span>
        )}
      </h3>

      {isLoading && (
        <div className="space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-4/5" />
        </div>
      )}

      <div className="space-y-4">
        {comments?.map((comment) => (
          <CommentItem
            key={comment.id}
            comment={comment}
            issueId={issueId}
            canEdit={comment.author_id === profile.id}
          />
        ))}
        {comments?.length === 0 && (
          <p className="text-sm text-muted-foreground">No comments yet.</p>
        )}
      </div>

      {canWrite && (
        <div className="flex items-start gap-2">
          <Textarea
            placeholder="Leave a comment… (⌘↵ to send)"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit();
            }}
            className="min-h-16 flex-1"
          />
          <Button
            size="icon"
            aria-label="Send comment"
            disabled={!draft.trim() || addComment.isPending}
            onClick={submit}
          >
            {addComment.isPending ? (
              <Loader2 className="animate-spin" />
            ) : (
              <SendHorizontal />
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
