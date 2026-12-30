import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

import { MIGRATIONS } from "@/server/schema";

/**
 * Postgres access (Supabase or any other Postgres 14+).
 *
 * Every table lives in the `projectflow` schema and is always written with
 * that prefix. That keeps the app apart from anything else in the database,
 * keeps its tables out of Supabase's public Data API, and means nothing
 * depends on per-connection settings, so both of Supabase's pooler modes work.
 */

/** Where attachments and backups live. */
export function dataDir() {
  const configured = process.env.DATA_DIR;
  if (configured) return path.resolve(/*turbopackIgnore: true*/ configured);
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "data");
}

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;

/** The part of `pg` the app uses; the tests also run it on an in-process Postgres. */
export interface Connection {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
  release(error?: Error | boolean): void;
}
export interface Database {
  connect(): Promise<Connection>;
  end(): Promise<void>;
}

const OID = { int8: 20, date: 1082, timestamptz: 1184, jsonb: 3802 };

/**
 * Column values as the app expects them: timestamps as ISO strings, dates as
 * `YYYY-MM-DD`, counts as numbers, and JSON as text (the mappers parse it).
 */
export const PARSERS: Record<number, (value: string) => unknown> = {
  [OID.int8]: Number,
  [OID.date]: (value) => value,
  [OID.timestamptz]: (value) => new Date(value).toISOString(),
  [OID.jsonb]: (value) => value,
};

const isSupabase = (host: string) => /\.supabase\.(co|com)$/.test(host);

/**
 * TLS settings. Supabase hosts always use TLS. Its certificates come from
 * Supabase's own authority, which Node doesn't know, so the server's identity
 * is only verified when DATABASE_CA_CERT is set (a file path or the PEM text).
 */
function tlsFor(url: URL): pg.PoolConfig["ssl"] {
  const mode = url.searchParams.get("sslmode");
  const configured = process.env.DATABASE_CA_CERT?.trim();
  if (mode === "disable") return false;
  if (configured) {
    const ca = configured.startsWith("-----BEGIN")
      ? configured.replace(/\\n/g, "\n")
      : fs.readFileSync(/*turbopackIgnore: true*/ configured, "utf8");
    return { ca, rejectUnauthorized: true };
  }
  if (mode === "verify-full" || mode === "verify-ca") return { rejectUnauthorized: true };
  if (mode || isSupabase(url.hostname)) return { rejectUnauthorized: false };
  return false;
}

export function poolConfig(connectionString: string | undefined): pg.PoolConfig {
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. In Supabase, open your project, click Connect, copy the Session pooler string and put it in .env as DATABASE_URL=...",
    );
  }
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    // Never echo the value: it contains the password.
    throw new Error(
      "DATABASE_URL isn't a valid URL. If the password has characters like # / ? or @, percent-encode them (for example # becomes %23).",
    );
  }
  const ssl = tlsFor(url);
  for (const key of ["sslmode", "sslrootcert", "pgbouncer"]) url.searchParams.delete(key);
  return {
    connectionString: url.toString(),
    ssl,
    // Supabase's smallest plan allows 15 session-pooler connections in total.
    max: Number(process.env.DATABASE_POOL_MAX) || 8,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
    types: {
      getTypeParser: ((oid: number, format?: "text" | "binary") =>
        PARSERS[oid] ?? pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
    },
  };
}

export function openDatabase(connectionString = process.env.DATABASE_URL): Database {
  const pool = new pg.Pool(poolConfig(connectionString));
  // Without a listener, a dropped idle connection would crash the process.
  pool.on("error", (error) => console.error("[db] idle connection lost:", error.message));
  return pool;
}

/** Host and database name for logs; never the user or password. */
export function databaseHost() {
  const url = new URL(poolConfig(process.env.DATABASE_URL).connectionString!);
  return `${url.hostname}${url.pathname}`;
}

/** Say what to do about the usual Supabase connection mistakes. */
export function explainConnectionError(error: Error): string {
  const code = (error as { code?: string }).code ?? "";
  if (!process.env.DATABASE_URL || error.message.startsWith("DATABASE_URL")) return error.message;
  const reason = `Can't connect to the database (${code || error.message}).`;
  if (["ENOTFOUND", "ENETUNREACH", "EHOSTUNREACH", "ETIMEDOUT"].includes(code)) {
    return `${reason} Supabase's direct connection (db.<project>.supabase.co) needs IPv6, which Docker usually lacks: use the Session pooler string instead. Also check that the project isn't paused.`;
  }
  if (code === "28P01") return `${reason} The user or password in DATABASE_URL is wrong.`;
  return reason;
}

// One pool per process, kept across dev hot reloads.
const globalForDb = globalThis as unknown as { __projectflowPool?: Database };

export function getDb(): Database {
  globalForDb.__projectflowPool ??= openDatabase();
  return globalForDb.__projectflowPool;
}

/** Replace the shared pool (tests). */
export function setDb(db: Database | undefined) {
  globalForDb.__projectflowPool = db;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------
interface Transaction {
  connection: Connection;
  afterCommit: (() => void)[];
  open: boolean;
}
const currentTransaction = new AsyncLocalStorage<Transaction>();

async function query(sql: string, params: unknown[] = []) {
  // Postgres text can't hold NUL characters.
  const values = params.map((p) => (typeof p === "string" ? p.replaceAll("\0", "") : p));
  const tx = currentTransaction.getStore();
  if (tx) {
    if (!tx.open) throw new Error("Query sent after its transaction ended (missing await?).");
    return tx.connection.query(sql, values);
  }
  const connection = await getDb().connect();
  let failure: Error | undefined;
  try {
    return await connection.query(sql, values);
  } catch (error) {
    failure = error as Error;
    throw error;
  } finally {
    connection.release(isBroken(failure));
  }
}

/** Errors without an SQLSTATE come from the connection itself, so don't reuse it. */
const isBroken = (error: Error | undefined) =>
  error !== undefined && !/^[0-9A-Z]{5}$/.test((error as { code?: string }).code ?? "");

/** The first row, or undefined. */
export async function one<T = Row>(sql: string, params?: unknown[]): Promise<T | undefined> {
  return (await query(sql, params)).rows[0] as T | undefined;
}

/** Every row. */
export async function many<T = Row>(sql: string, params?: unknown[]): Promise<T[]> {
  return (await query(sql, params)).rows as T[];
}

/** Run a write and return how many rows it changed. */
export async function exec(sql: string, params?: unknown[]): Promise<number> {
  return (await query(sql, params)).rowCount ?? 0;
}

/**
 * Run `fn` in one transaction; every query inside it uses that transaction.
 * A call inside another transaction joins it. Await queries one at a time in
 * here: they share a single connection.
 */
export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (currentTransaction.getStore()) return fn();
  const connection = await getDb().connect();
  const tx: Transaction = { connection, afterCommit: [], open: true };
  let failure: Error | undefined;
  let result: T;
  try {
    await connection.query("begin");
    result = await currentTransaction.run(tx, fn);
    tx.open = false;
    await connection.query("commit");
  } catch (error) {
    tx.open = false;
    try {
      await connection.query("rollback");
    } catch (rollbackError) {
      failure = rollbackError as Error;
    }
    throw error;
  } finally {
    connection.release(failure);
  }
  for (const hook of tx.afterCommit) hook();
  return result;
}

/** Run `hook` once the current transaction commits, or now if there isn't one. */
export function afterCommit(hook: () => void) {
  const tx = currentTransaction.getStore();
  if (tx) tx.afterCommit.push(hook);
  else hook();
}

/** Hold a named lock until the current transaction ends. */
export async function lock(name: string) {
  await query("select pg_advisory_xact_lock(hashtext($1))", [`projectflow:${name}`]);
}

// ---------------------------------------------------------------------------
// Migrations
// ---------------------------------------------------------------------------
/** The schema version in the database: 0 when ProjectFlow was never set up there. */
export async function schemaVersion(): Promise<number> {
  const found = await one<{ present: boolean }>(
    "select to_regclass('projectflow.schema_migrations') is not null as present",
  );
  if (!found?.present) return 0;
  const row = await one<{ version: number }>(
    "select coalesce(max(version), 0)::int as version from projectflow.schema_migrations",
  );
  return row?.version ?? 0;
}

/** Apply any migrations the database hasn't seen yet, in one transaction. */
export async function migrate() {
  await transaction(async () => {
    // Two servers starting together must not both migrate.
    await lock("migrate");
    const current = await schemaVersion();
    if (current > MIGRATIONS.length) {
      throw new Error(
        `This database was set up by a newer ProjectFlow (schema ${current}, this build knows ${MIGRATIONS.length}). Upgrade the image instead of downgrading.`,
      );
    }
    for (let i = current; i < MIGRATIONS.length; i++) {
      for (const statement of MIGRATIONS[i]) await query(statement);
      await query("insert into projectflow.schema_migrations (version) values ($1)", [i + 1]);
    }
  });
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------
let lastTick = 0;

/**
 * The current time as an ISO string, always later than the previous call, so
 * rows written in the same millisecond still sort in the order they were made.
 */
export function now() {
  lastTick = Math.max(Date.now(), lastTick + 1);
  return new Date(lastTick).toISOString();
}

export const newId = () => crypto.randomUUID();

/** JSON for a jsonb column, without the NULs and half emoji Postgres rejects. */
export const json = (value: unknown) =>
  JSON.stringify(value, (_key, v) => (typeof v === "string" ? v.toWellFormed().replaceAll("\0", "") : v));
