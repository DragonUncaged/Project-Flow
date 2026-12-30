import crypto from "node:crypto";

import { exec, lock, newId, now, one, transaction } from "@/server/db";
import { badRequest, forbidden, fromDbError, unauthorized } from "@/server/errors";
import { toProfile, type UserRow } from "@/server/mappers";
import { createWorkspace } from "@/server/workspaces";
import { getSetting, setSetting } from "@/server/settings";
import type { Profile } from "@/lib/database.types";

export const SESSION_COOKIE = "pf_session";
const SESSION_DAYS = 30;

// ---------------------------------------------------------------------------
// Passwords (scrypt, no native dependency)
// ---------------------------------------------------------------------------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, n, r, p, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt") return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return crypto.timingSafeEqual(actual, expected);
}

// A fixed hash so unknown emails take as long as wrong passwords.
let dummyHash: string | null = null;

// ---------------------------------------------------------------------------
// Sessions: random token in an httpOnly cookie, only its sha256 is stored
// ---------------------------------------------------------------------------
const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

export async function createSession(userId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await exec(
    "insert into projectflow.sessions (id, user_id, expires_at, created_at) values ($1, $2, $3, $4)",
    [sha256(token), userId, expires.toISOString(), now()],
  );
  return { token, expires };
}

export async function userFromSessionToken(token: string | undefined | null): Promise<UserRow | null> {
  if (!token) return null;
  const row = await one<UserRow & { session_expires_at: string }>(
    `select u.* , s.expires_at as session_expires_at from projectflow.sessions s
       join projectflow.users u on u.id = s.user_id where s.id = $1`,
    [sha256(token)],
  );
  if (!row) return null;
  if (row.session_expires_at < now()) {
    await deleteSession(token);
    return null;
  }
  return row;
}

export async function deleteSession(token: string | undefined | null) {
  if (!token) return;
  await exec("delete from projectflow.sessions where id = $1", [sha256(token)]);
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------
export async function isSetupComplete(): Promise<boolean> {
  const row = await one("select 1 from projectflow.users limit 1");
  return Boolean(row);
}

function normalizeEmail(email: unknown) {
  const clean = String(email ?? "")
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    throw badRequest("Please enter a valid email address.");
  }
  return clean;
}

function checkPassword(password: unknown) {
  const value = String(password ?? "");
  if (value.length < 8) throw badRequest("Password must be at least 8 characters.");
  if (value.length > 200) throw badRequest("That password is too long.");
  return value;
}

async function insertUser(input: {
  email: string;
  password: string;
  fullName: string;
  isInstanceAdmin: boolean;
}): Promise<UserRow> {
  const ts = now();
  try {
    const user = await one<UserRow>(
      `insert into projectflow.users (id, email, password_hash, full_name, is_instance_admin, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $6) returning *`,
      [
        newId(),
        input.email,
        hashPassword(input.password),
        input.fullName || input.email.split("@")[0],
        input.isInstanceAdmin,
        ts,
      ],
    );
    return user!;
  } catch (error) {
    fromDbError(error, "An account with that email already exists.");
  }
}

/**
 * First run: create the instance admin and, optionally, their first
 * workspace. Only works while the database has no users.
 */
export async function completeSetup(input: {
  name?: unknown;
  email?: unknown;
  password?: unknown;
  workspaceName?: unknown;
  workspaceSlug?: unknown;
}) {
  return await transaction(async () => {
    // Two people finishing setup at the same moment must not both become admin.
    await lock("setup");
    if (await isSetupComplete()) throw forbidden("Setup has already been completed.");
    const user = await insertUser({
      email: normalizeEmail(input.email),
      password: checkPassword(input.password),
      fullName: String(input.name ?? "")
        .trim()
        .slice(0, 100),
      isInstanceAdmin: true,
    });
    await setSetting("signup_mode", "invite_only");
    let workspaceSlug: string | null = null;
    if (input.workspaceName && String(input.workspaceName).trim()) {
      const ws = await createWorkspace(user.id, input.workspaceName, input.workspaceSlug);
      workspaceSlug = ws.slug;
    }
    return { user: toProfile(user), workspaceSlug };
  });
}

export type SignupMode = "open" | "invite_only";

export async function signupMode(): Promise<SignupMode> {
  return (await getSetting("signup_mode")) === "open" ? "open" : "invite_only";
}

export async function register(input: { name?: unknown; email?: unknown; password?: unknown }) {
  if (!(await isSetupComplete())) throw forbidden("Finish setup first.");
  const email = normalizeEmail(input.email);
  if ((await signupMode()) === "invite_only") {
    const invited = await one("select 1 from projectflow.workspace_invites where email = $1 limit 1", [
      email,
    ]);
    if (!invited) {
      throw forbidden("Sign-up is invite only on this server. Ask a workspace admin to invite this email.");
    }
  }
  const user = await insertUser({
    email,
    password: checkPassword(input.password),
    fullName: String(input.name ?? "")
      .trim()
      .slice(0, 100),
    isInstanceAdmin: false,
  });
  return toProfile(user);
}

export async function login(input: { email?: unknown; password?: unknown }): Promise<Profile> {
  const email = String(input.email ?? "")
    .trim()
    .toLowerCase();
  const password = String(input.password ?? "");
  const row = await one<UserRow>("select * from projectflow.users where email = $1", [email]);
  if (!row) {
    dummyHash ??= hashPassword("not-a-real-password");
    verifyPassword(password, dummyHash);
    throw unauthorized("Invalid email or password.");
  }
  if (!verifyPassword(password, row.password_hash)) {
    throw unauthorized("Invalid email or password.");
  }
  return toProfile(row);
}

export async function setSignupMode(actor: UserRow, mode: unknown) {
  if (!actor.is_instance_admin) throw forbidden();
  if (mode !== "open" && mode !== "invite_only") throw badRequest("Unknown sign-up mode.");
  await setSetting("signup_mode", mode);
  return mode as SignupMode;
}
