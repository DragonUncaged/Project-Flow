import fs from "node:fs";
import path from "node:path";

import { dataDir, getDb, newId, now } from "@/server/db";
import { badRequest, forbidden, notFound } from "@/server/errors";
import { publish } from "@/server/events";
import { canAdminister, issueWorkspace, requireMember, requireWriter } from "@/server/permissions";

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
  const base = path.basename(name).replace(/[\u0000-\u001f"\\/]/g, "_").trim();
  return (base || "file").slice(0, 200);
}

export function listAttachments(userId: string, issueId: string): AttachmentRow[] {
  requireMember(userId, issueWorkspace(issueId).workspaceId);
  return getDb()
    .prepare("select * from attachments where issue_id = ? order by created_at asc, rowid asc")
    .all(issueId) as AttachmentRow[];
}

export async function saveAttachment(userId: string, issueId: string, file: File) {
  const { workspaceId } = issueWorkspace(issueId);
  requireWriter(userId, workspaceId);
  if (file.size === 0) throw badRequest("That file is empty.");
  if (file.size > MAX_BYTES) {
    throw badRequest(`Files can be up to ${Math.round(MAX_BYTES / 1024 / 1024)} MB.`);
  }
  const id = newId();
  fs.mkdirSync(uploadsDir(), { recursive: true });
  fs.writeFileSync(path.join(uploadsDir(), id), Buffer.from(await file.arrayBuffer()));
  const mime = (file.type || "application/octet-stream").slice(0, 100);
  getDb()
    .prepare(
      "insert into attachments (id, issue_id, uploader_id, filename, mime, size, created_at) values (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(id, issueId, userId, cleanFilename(file.name), mime, file.size, now());
  publish({ workspaceId, topics: [`issue:${issueId}`] });
  return getDb().prepare("select * from attachments where id = ?").get(id) as AttachmentRow;
}

export function readAttachment(userId: string, attachmentId: string) {
  const row = getDb().prepare("select * from attachments where id = ?").get(attachmentId) as
    | AttachmentRow
    | undefined;
  if (!row) throw notFound();
  requireMember(userId, issueWorkspace(row.issue_id).workspaceId);
  const file = path.join(uploadsDir(), row.id);
  if (!fs.existsSync(file)) throw notFound("The file is missing from the data folder.");
  return { row, data: fs.readFileSync(file), inline: INLINE_TYPES.has(row.mime) };
}

export function deleteAttachment(userId: string, attachmentId: string) {
  const row = getDb().prepare("select * from attachments where id = ?").get(attachmentId) as
    | AttachmentRow
    | undefined;
  if (!row) throw notFound();
  const { workspaceId } = issueWorkspace(row.issue_id);
  const role = requireMember(userId, workspaceId);
  if (row.uploader_id !== userId && !canAdminister(role)) throw forbidden();
  getDb().prepare("delete from attachments where id = ?").run(attachmentId);
  fs.rmSync(path.join(uploadsDir(), row.id), { force: true });
  publish({ workspaceId, topics: [`issue:${row.issue_id}`] });
}
