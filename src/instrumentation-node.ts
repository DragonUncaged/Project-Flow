/**
 * Runs once when the server starts: opens the database (which applies any
 * pending migrations, after backing up an existing database) and schedules
 * nightly backups.
 */
import fs from "node:fs";
import Database from "better-sqlite3";

import { createBackup, scheduleBackups } from "@/server/backup";
import { databasePath, getDb, openDatabase, setDb } from "@/server/db";
import { MIGRATIONS } from "@/server/schema";

export async function startServer() {
  const file = databasePath();
  if (fs.existsSync(file)) {
    // Peek at the schema version without migrating, so an upgrade gets a
    // backup taken before its new migrations run.
    const peek = new Database(file, { readonly: true, fileMustExist: true });
    const version = peek.pragma("user_version", { simple: true }) as number;
    peek.close();
    if (version > 0 && version < MIGRATIONS.length) {
      const raw = new Database(file);
      setDb(raw);
      await createBackup("upgrade");
      raw.close();
      setDb(undefined);
    }
  }

  setDb(openDatabase(file));
  getDb();
  scheduleBackups();
  console.log(`[projectflow] database ready at ${file}`);
}
