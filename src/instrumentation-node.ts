/**
 * Runs once when the server starts: connects to the database, applies any
 * pending migrations (after backing up an existing database) and schedules
 * nightly backups.
 */
import fs from "node:fs";

import { completeSetup, isSetupComplete } from "@/server/auth";
import { createBackup, restoreBackup, scheduleBackups } from "@/server/backup";
import { databaseHost, explainConnectionError, migrate, schemaVersion } from "@/server/db";
import { MIGRATIONS } from "@/server/schema";

export async function startServer() {
  // Serverless hosts have no disk to keep backup files on.
  const hasDisk = !process.env.VERCEL;
  let version: number;
  try {
    version = await schemaVersion();
  } catch (error) {
    const message = `[projectflow] ${explainConnectionError(error as Error)}`;
    if (!hasDisk) throw new Error(message);
    // Next.js would keep running and answer every request with an error.
    // Exiting lets Docker restart the container until the database is back.
    console.error(message);
    process.exit(1);
  }
  if (hasDisk && version > 0 && version < MIGRATIONS.length) await createBackup("upgrade");
  await migrate();
  await restoreFromEnv();
  await bootstrapAdminFromEnv();
  if (hasDisk) scheduleBackups();
  console.log(`[projectflow] database ready at ${databaseHost()}`);
}

/** With RESTORE_FROM set to a backup file, an empty database is filled from it on start. */
async function restoreFromEnv() {
  const file = process.env.RESTORE_FROM;
  if (!file || (await isSetupComplete())) return;
  const rows = await restoreBackup(fs.readFileSync(/*turbopackIgnore: true*/ file));
  console.log(`[projectflow] restored ${rows} rows from ${file}`);
}

/**
 * Headless first run: with ADMIN_EMAIL and ADMIN_PASSWORD set, an empty
 * database gets its admin (and optionally WORKSPACE_NAME) on start, so the
 * /setup page is never needed. Ignored once any user exists.
 */
async function bootstrapAdminFromEnv() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || (await isSetupComplete())) return;
  try {
    const result = await completeSetup({
      email,
      password,
      name: process.env.ADMIN_NAME ?? "",
      workspaceName: process.env.WORKSPACE_NAME ?? "",
    });
    console.log(
      `[projectflow] created admin ${result.user.email}${result.workspaceSlug ? ` and workspace /${result.workspaceSlug}` : ""} from environment`,
    );
  } catch (error) {
    console.error(
      "[projectflow] could not create the admin from ADMIN_EMAIL/ADMIN_PASSWORD:",
      (error as Error).message,
    );
  }
}
