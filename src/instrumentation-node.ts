/**
 * Runs once when the server starts: opens the database (which applies any
 * pending migrations, after backing up an existing database) and schedules
 * nightly backups.
 */
import fs from "node:fs";
import Database from "better-sqlite3";

import { completeSetup, isSetupComplete } from "@/server/auth";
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
  bootstrapAdminFromEnv();
  scheduleBackups();
  console.log(`[projectflow] database ready at ${file}`);
}

/**
 * Headless first run: with ADMIN_EMAIL and ADMIN_PASSWORD set, an empty
 * database gets its admin (and optionally WORKSPACE_NAME) on start, so the
 * /setup page is never needed. Ignored once any user exists.
 */
function bootstrapAdminFromEnv() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || isSetupComplete()) return;
  try {
    const result = completeSetup({
      email,
      password,
      name: process.env.ADMIN_NAME ?? "",
      workspaceName: process.env.WORKSPACE_NAME ?? "",
    });
    console.log(
      `[projectflow] created admin ${result.user.email}${result.workspaceSlug ? ` and workspace /${result.workspaceSlug}` : ""} from environment`,
    );
  } catch (error) {
    console.error("[projectflow] could not create the admin from ADMIN_EMAIL/ADMIN_PASSWORD:", (error as Error).message);
  }
}
