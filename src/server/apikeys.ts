import crypto from "node:crypto";

import { getDb, newId, now } from "@/server/db";
import { badRequest, notFound } from "@/server/errors";
import type { UserRow } from "@/server/mappers";

/**
 * Personal API keys. A key acts as its owner, with the owner's workspace
 * roles. Only a sha256 of the key is stored; the key itself is shown once.
 */
const PREFIX = "pf_";
const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
}

export function listApiKeys(userId: string): ApiKeyInfo[] {
  return getDb()
    .prepare(
      "select id, name, prefix, created_at, last_used_at from api_keys where user_id = ? order by created_at desc",
    )
    .all(userId) as ApiKeyInfo[];
}

export function createApiKey(userId: string, nameInput: unknown) {
  const name = String(nameInput ?? "").trim();
  if (name.length < 1 || name.length > 60) throw badRequest("Give the key a name of 1 to 60 characters.");
  const token = PREFIX + crypto.randomBytes(24).toString("base64url");
  const id = newId();
  getDb()
    .prepare(
      "insert into api_keys (id, user_id, name, token_hash, prefix, created_at) values (?, ?, ?, ?, ?, ?)",
    )
    .run(id, userId, name, sha256(token), token.slice(0, 7), now());
  return { id, name, token };
}

export function revokeApiKey(userId: string, keyId: string) {
  const result = getDb()
    .prepare("delete from api_keys where id = ? and user_id = ?")
    .run(keyId, userId);
  if (result.changes === 0) throw notFound();
}

export function userFromApiKey(token: string): UserRow | null {
  if (!token.startsWith(PREFIX)) return null;
  const db = getDb();
  const hash = sha256(token);
  const row = db
    .prepare(
      "select u.*, k.id as key_id from api_keys k join users u on u.id = k.user_id where k.token_hash = ?",
    )
    .get(hash) as (UserRow & { key_id: string }) | undefined;
  if (!row) return null;
  db.prepare("update api_keys set last_used_at = ? where id = ?").run(now(), row.key_id);
  const { key_id: _unused, ...user } = row;
  void _unused;
  return user;
}
