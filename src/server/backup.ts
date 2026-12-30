import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

import { dataDir, exec, lock, many, one, schemaVersion, transaction } from "@/server/db";
import { MIGRATIONS, TABLES } from "@/server/schema";

/**
 * Backups are gzipped JSON with every row of every table, so they don't depend
 * on Supabase or on matching Postgres tools. Sign-in sessions are left out:
 * after a restore, everyone signs in again. Attachments are separate files in
 * DATA_DIR/uploads.
 */
const FORMAT = "projectflow-backup-1";
const SKIPPED = new Set(["sessions", "schema_migrations"]);
const KEEP = Number(process.env.BACKUP_KEEP ?? 7);

interface BackupFile {
  format: string;
  schema: number;
  created_at: string;
  tables: Record<string, unknown[]>;
}

export function backupDir() {
  return path.join(dataDir(), "backups");
}

export function backupName(reason: "nightly" | "download" | "upgrade") {
  return `projectflow-${new Date().toISOString().replace(/[:.]/g, "-")}-${reason}.json.gz`;
}

/** The whole database as of one moment, safe while the app is running. */
export async function exportDatabase(): Promise<Buffer> {
  const text = await transaction(async () => {
    await exec("set transaction isolation level repeatable read, read only");
    const tables = await many<{ name: string }>(
      "select tablename::text as name from pg_catalog.pg_tables where schemaname = 'projectflow' order by tablename",
    );
    const parts: string[] = [];
    for (const { name } of tables) {
      if (SKIPPED.has(name)) continue;
      const rows = await many<{ row: string }>(
        `select to_jsonb(t)::text as row from projectflow."${name}" t`,
      );
      parts.push(`${JSON.stringify(name)}:[${rows.map((r) => r.row).join(",")}]`);
    }
    const head = { format: FORMAT, schema: await schemaVersion(), created_at: new Date().toISOString() };
    return `${JSON.stringify(head).slice(0, -1)},"tables":{${parts.join(",")}}}`;
  });
  return promisify(gzip)(text);
}

/** Write a backup to DATA_DIR/backups and keep only the newest `BACKUP_KEEP`. */
export async function createBackup(reason: "nightly" | "upgrade") {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, backupName(reason));
  fs.writeFileSync(file, await exportDatabase(), { mode: 0o600 });
  prune();
  return file;
}

function prune() {
  const dir = backupDir();
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith("projectflow-") && f.endsWith(".json.gz"))
    .sort();
  for (const old of files.slice(0, Math.max(files.length - KEEP, 0))) {
    fs.rmSync(path.join(dir, old), { force: true });
  }
}

/** Load a backup into a database that has no users yet. All or nothing. */
export async function restoreBackup(data: Buffer) {
  const backup = JSON.parse((await promisify(gunzip)(data)).toString("utf8")) as BackupFile;
  if (backup.format !== FORMAT) throw new Error("That isn't a ProjectFlow backup.");
  if (backup.schema !== MIGRATIONS.length) {
    throw new Error(
      `That backup has schema ${backup.schema} but this build uses ${MIGRATIONS.length}. Restore it with the version that made it, then upgrade.`,
    );
  }
  return transaction(async () => {
    await lock("setup");
    if (await one("select 1 from projectflow.users limit 1")) {
      throw new Error("This database already has users, so nothing was restored.");
    }
    let rows = 0;
    // TABLES lists every table after the ones it refers to.
    for (const table of TABLES) {
      const content = backup.tables[table];
      if (!content?.length) continue;
      rows += await exec(
        `insert into projectflow.${table} select * from jsonb_populate_recordset(null::projectflow.${table}, $1::jsonb)`,
        [JSON.stringify(content)],
      );
    }
    return rows;
  });
}

const globalForBackup = globalThis as unknown as { __projectflowBackupTimer?: NodeJS.Timeout };

/** Nightly backups; set BACKUP_INTERVAL_HOURS=0 to turn them off. */
export function scheduleBackups() {
  const hours = Number(process.env.BACKUP_INTERVAL_HOURS ?? 24);
  if (!hours || globalForBackup.__projectflowBackupTimer) return;
  const timer = setInterval(
    () => {
      createBackup("nightly").catch((error) => console.error("[backup] failed", error));
    },
    hours * 60 * 60 * 1000,
  );
  timer.unref();
  globalForBackup.__projectflowBackupTimer = timer;
}
