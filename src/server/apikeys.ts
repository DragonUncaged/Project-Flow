import crypto from "node:crypto";

import { exec, many, newId, now, one } from "@/server/db";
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

export async function listApiKeys(userId: string): Promise<ApiKeyInfo[]> {
  return await many<ApiKeyInfo>(
    "select id, name, prefix, created_at, last_used_at from projectflow.api_keys where user_id = $1 order by created_at desc",
    [userId],
  );
}

export async function createApiKey(userId: string, nameInput: unknown) {
  const name = String(nameInput ?? "").trim();
  if (name.length < 1 || name.length > 60) throw badRequest("Give the key a name of 1 to 60 characters.");
  const token = PREFIX + crypto.randomBytes(24).toString("base64url");
  const id = newId();
  await exec(
    "insert into projectflow.api_keys (id, user_id, name, token_hash, prefix, created_at) values ($1, $2, $3, $4, $5, $6)",
    [id, userId, name, sha256(token), token.slice(0, 7), now()],
  );
  return { id, name, token };
}

export async function revokeApiKey(userId: string, keyId: string) {
  const removed = await exec("delete from projectflow.api_keys where id = $1 and user_id = $2", [
    keyId,
    userId,
  ]);
  if (removed === 0) throw notFound();
}

export async function userFromApiKey(token: string): Promise<UserRow | null> {
  if (!token.startsWith(PREFIX)) return null;
  const user = await one<UserRow>(
    `with used as (
       update projectflow.api_keys set last_used_at = $2 where token_hash = $1 returning user_id
     )
     select u.* from projectflow.users u join used on used.user_id = u.id`,
    [sha256(token), now()],
  );
  return user ?? null;
}
