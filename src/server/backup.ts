import fs from "node:fs";
import path from "node:path";

import { dataDir, getDb } from "@/server/db";

export function backupDir() {
  return path.join(dataDir(), "backups");
}

const KEEP = Number(process.env.BACKUP_KEEP ?? 7);

/**
 * Write a consistent copy of the live database (SQLite online backup, safe
 * while the app is running) and keep only the newest `BACKUP_KEEP` copies.
 */
export async function createBackup(reason: "nightly" | "download" | "upgrade" | "manual") {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `projectflow-${stamp}-${reason}.db`);
  await getDb().backup(file);
  prune();
  return file;
}

function prune() {
  const dir = backupDir();
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith("projectflow-") && f.endsWith(".db"))
    .sort();
  for (const old of files.slice(0, Math.max(files.length - KEEP, 0))) {
    fs.rmSync(path.join(dir, old), { force: true });
  }
}

const DAY = 24 * 60 * 60 * 1000;
const globalForBackup = globalThis as unknown as { __projectflowBackupTimer?: NodeJS.Timeout };

/** Nightly backups; set BACKUP_INTERVAL_HOURS=0 to turn them off. */
export function scheduleBackups() {
  const hours = Number(process.env.BACKUP_INTERVAL_HOURS ?? 24);
  if (!hours || globalForBackup.__projectflowBackupTimer) return;
  const interval = hours === 24 ? DAY : hours * 60 * 60 * 1000;
  const timer = setInterval(() => {
    createBackup("nightly").catch((error) => console.error("[backup] failed", error));
  }, interval);
  timer.unref();
  globalForBackup.__projectflowBackupTimer = timer;
}
