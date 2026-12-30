import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach } from "vitest";

import { exec, migrate, openDatabase, PARSERS, setDb, type Database } from "@/server/db";
import { HttpError } from "@/server/errors";

/**
 * Tests run on PGlite, a Postgres that lives inside the test process, so
 * `npm test` needs no server. Set TEST_DATABASE_URL to run them on a real one:
 * its `projectflow` schema is DELETED before every test, so never point it at
 * a database you care about.
 */
function inProcess(): Database {
  const db = new PGlite({ parsers: PARSERS });
  // PGlite is one connection, so hand it out to one user at a time.
  let free: Promise<void> = Promise.resolve();
  return {
    async connect() {
      const previous = free;
      let release = () => {};
      free = new Promise((resolve) => (release = resolve));
      await previous;
      return {
        async query(sql, params) {
          const result = await db.query(sql, params);
          return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
        },
        release: () => release(),
      };
    },
    end: () => db.close(),
  };
}

/** Give every test in the file an empty, freshly migrated database. */
export function freshDatabase() {
  const url = process.env.TEST_DATABASE_URL;
  if (url && !/test/.test(new URL(url).pathname)) {
    throw new Error("TEST_DATABASE_URL must name a database with 'test' in its name; its data is deleted.");
  }
  const db = url ? openDatabase(url) : inProcess();
  beforeEach(async () => {
    setDb(db);
    await exec("drop schema if exists projectflow cascade");
    await migrate();
  });
  afterAll(async () => {
    setDb(undefined);
    await db.end();
  });
}

/** The HTTP status a call fails with, or null when it works. */
export async function status(fn: () => Promise<unknown>): Promise<number | null> {
  try {
    await fn();
    return null;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
}
