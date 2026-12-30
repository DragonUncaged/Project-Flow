import fs from "node:fs";
import path from "node:path";

import { dataDir, exec, many, newId, now, one } from "@/server/db";
import { badRequest, forbidden, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { canAdminister, requireIssueAccess } from "@/server/permissions";

/** Files live in DATA_DIR/uploads, named by id; the database keeps the metadata. */
export function uploadsDir() {
  return path.join(dataDir(), "uploads");
}

export const MAX_BYTES = Number(process.env.ATTACHMENT_MAX_MB ?? 25) * 1024 * 1024;

/** Types a browser may show inline; everything else downloads. */
const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);

export interface AttachmentRow {
  id: string;
  issue_id: string;
  uploader_id: string;
  filename: string;
  mime: string;
  size: number;
  created_at: string;
}

function cleanFilename(name: string) {
  const base = path
    .basename(name)
    .replace(/[\u0000-\u001f"\\/]/g, "_")
    .trim();
  return (base || "file").slice(0, 200);
}

export async function listAttachments(userId: string, issueId: string): Promise<AttachmentRow[]> {
  await requireIssueAccess(userId, issueId);
  return await many<AttachmentRow>(
    "select * from projectflow.attachments where issue_id = $1 order by created_at asc, id asc",
    [issueId],
  );
}

export async function saveAttachment(userId: string, issueId: string, file: File) {
  const { workspaceId } = await requireIssueAccess(userId, issueId, "write");
  if (file.size === 0) throw badRequest("That file is empty.");
  if (file.size > MAX_BYTES) {
    throw badRequest(`Files can be up to ${Math.round(MAX_BYTES / 1024 / 1024)} MB.`);
  }
  const id = newId();
  fs.mkdirSync(uploadsDir(), { recursive: true });
  fs.writeFileSync(path.join(uploadsDir(), id), Buffer.from(await file.arrayBuffer()));
  const mime = (file.type || "application/octet-stream").slice(0, 100);
  await exec(
    "insert into projectflow.attachments (id, issue_id, uploader_id, filename, mime, size, created_at) values ($1, $2, $3, $4, $5, $6, $7)",
    [id, issueId, userId, cleanFilename(file.name), mime, file.size, now()],
  );
  publish({ workspaceId, topics: [`issue:${issueId}`] });
  return await one<AttachmentRow>("select * from projectflow.attachments where id = $1", [id]);
}

export async function readAttachment(userId: string, attachmentId: string) {
  const row = await one<AttachmentRow>("select * from projectflow.attachments where id = $1", [attachmentId]);
  if (!row) throw notFound();
  await requireIssueAccess(userId, row.issue_id);
  const file = path.join(uploadsDir(), row.id);
  if (!fs.existsSync(file)) throw notFound("The file is missing from the data folder.");
  return { row, data: fs.readFileSync(file), inline: INLINE_TYPES.has(row.mime) };
}

export async function deleteAttachment(userId: string, attachmentId: string) {
  const row = await one<AttachmentRow>("select * from projectflow.attachments where id = $1", [attachmentId]);
  if (!row) throw notFound();
  const { workspaceId, role } = await requireIssueAccess(userId, row.issue_id);
  if (row.uploader_id !== userId && !canAdminister(role)) throw forbidden();
  await exec("delete from projectflow.attachments where id = $1", [attachmentId]);
  fs.rmSync(path.join(uploadsDir(), row.id), { force: true });
  publish({ workspaceId, topics: [`issue:${row.issue_id}`] });
}
