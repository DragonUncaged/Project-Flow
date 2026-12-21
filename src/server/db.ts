import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

import { MIGRATIONS } from "@/server/schema";

export type DB = Database.Database;

/** Where the database file, uploads and backups live. One volume = one install. */
export function dataDir() {
  const configured = process.env.DATA_DIR;
  if (configured) return path.resolve(/*turbopackIgnore: true*/ configured);
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "data");
}

export function databasePath() {
  return path.join(dataDir(), "projectflow.db");
}

/** Apply any migrations the database hasn't seen yet, in one transaction. */
export function migrate(db: DB) {
  const current = db.pragma("user_version", { simple: true }) as number;
  if (current > MIGRATIONS.length) {
    throw new Error(
      `This database was created by a newer ProjectFlow (schema ${current}, this build knows ${MIGRATIONS.length}). Upgrade the image instead of downgrading.`,
    );
  }
  if (current === MIGRATIONS.length) return;

  db.transaction(() => {
    for (let i = current; i < MIGRATIONS.length; i++) {
      db.exec(MIGRATIONS[i]);
    }
    db.pragma(`user_version = ${MIGRATIONS.length}`);
  })();
}

export function openDatabase(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  migrate(db);
  return db;
}

// One connection per process, kept across dev hot reloads.
const globalForDb = globalThis as unknown as { __projectflowDb?: DB };

export function getDb(): DB {
  if (!globalForDb.__projectflowDb) {
    globalForDb.__projectflowDb = openDatabase(databasePath());
  }
  return globalForDb.__projectflowDb;
}

/** Replace the shared connection (start-up and tests). */
export function setDb(db: DB | undefined) {
  globalForDb.__projectflowDb = db;
}

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();
