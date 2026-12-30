import { afterEach, describe, expect, it, vi } from "vitest";

import * as auth from "@/server/auth";
import { exportDatabase, restoreBackup } from "@/server/backup";
import {
  afterCommit,
  exec,
  explainConnectionError,
  many,
  migrate,
  now,
  one,
  poolConfig,
  schemaVersion,
  transaction,
} from "@/server/db";
import { bus, type LiveEvent } from "@/server/events";
import * as issues from "@/server/issues";
import type { UserRow } from "@/server/mappers";
import { handleRpc } from "@/server/mcp";
import { membersWhoCanSee } from "@/server/permissions";
import { MIGRATIONS, TABLES } from "@/server/schema";
import * as ws from "@/server/workspaces";

import { status, freshDatabase } from "./database";

freshDatabase();
afterEach(() => vi.unstubAllEnvs());

async function world() {
  const { user } = await auth.completeSetup({
    name: "Ada",
    email: "ada@example.com",
    password: "correct-horse",
    workspaceName: "Acme",
  });
  const admin = (await one<UserRow>("select * from projectflow.users where id = $1", [user.id]))!;
  const workspace = (await one<{ id: string }>("select id from projectflow.workspaces"))!;
  const project = await ws.createProject(admin.id, workspace.id, { name: "Mobile", key: "MA" });
  return { admin, workspace, project };
}

describe("connection settings", () => {
  const url = "postgresql://postgres.ref:s3cret@aws-1-eu-west-1.pooler.supabase.com:5432/postgres";

  it("always encrypts connections to Supabase, and verifies them when given its certificate", () => {
    expect(poolConfig(url).ssl).toEqual({ rejectUnauthorized: false });
    expect(poolConfig(`${url}?sslmode=verify-full`).ssl).toEqual({ rejectUnauthorized: true });
    expect(poolConfig(`${url}?sslmode=require`).connectionString).not.toContain("sslmode");
    vi.stubEnv("DATABASE_CA_CERT", "-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----");
    expect(poolConfig(url).ssl).toEqual({
      ca: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
      rejectUnauthorized: true,
    });
  });

  it("explains mistakes without showing the password", () => {
    expect(() => poolConfig(undefined)).toThrow(/DATABASE_URL is not set/);
    const message = (() => {
      try {
        poolConfig("postgresql://postgres:s3cret#1/x@host:5432/postgres");
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(message).toMatch(/percent-encode/);
    expect(message).not.toContain("s3cret");
    vi.stubEnv("DATABASE_URL", url);
    const offline = Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    expect(explainConnectionError(offline)).toMatch(/Session pooler/);
  });
});

describe("migrations", () => {
  it("run once, list every table for backups, and refuse a newer database", async () => {
    await migrate();
    expect(await schemaVersion()).toBe(MIGRATIONS.length);
    const tables = await many<{ name: string }>(
      "select tablename::text as name from pg_tables where schemaname = 'projectflow' and tablename <> 'schema_migrations'",
    );
    expect(tables.map((t) => t.name).sort()).toEqual([...TABLES].sort());
    await exec("insert into projectflow.schema_migrations (version) values (999)");
    await expect(migrate()).rejects.toThrow(/newer ProjectFlow/);
  });
});

describe("transactions", () => {
  it("roll back together and only announce changes that were saved", async () => {
    const heard: string[] = [];
    await expect(
      transaction(async () => {
        await exec("insert into projectflow.settings (key, value) values ('a', '1')");
        afterCommit(() => heard.push("a"));
        throw new Error("stop");
      }),
    ).rejects.toThrow("stop");
    expect(await many("select * from projectflow.settings")).toEqual([]);
    expect(heard).toEqual([]);

    await transaction(async () => {
      await exec("insert into projectflow.settings (key, value) values ('b', '1')");
      afterCommit(() => heard.push("b"));
      expect(heard).toEqual([]);
    });
    expect(heard).toEqual(["b"]);
  });

  it("publishes a new issue only once it can be read", async () => {
    const w = await world();
    const reads: Promise<unknown>[] = [];
    const listener = (event: LiveEvent) => {
      const id = event.topics.find((t) => t.startsWith("issue:"))?.slice(6);
      if (id) reads.push(issues.getIssueDetail(w.admin.id, id));
    };
    bus().on("change", listener);
    await issues.createIssue(w.admin.id, w.project.id, { title: "x" });
    bus().off("change", listener);
    expect(reads.length).toBeGreaterThan(0);
    await expect(Promise.all(reads)).resolves.toBeDefined();
  });
});

describe("simultaneous requests", () => {
  it("let only one person finish setup", async () => {
    const attempts = await Promise.all(
      ["a", "b", "c"].map((name) =>
        status(() => auth.completeSetup({ email: `${name}@example.com`, password: "12345678" })),
      ),
    );
    expect(attempts.filter((s) => s === null)).toHaveLength(1);
    expect(await many("select id from projectflow.users")).toHaveLength(1);
  });

  it("never give two issues the same number", async () => {
    const w = await world();
    const made = await Promise.all(
      Array.from({ length: 12 }, (_, i) => issues.createIssue(w.admin.id, w.project.id, { title: `t${i}` })),
    );
    expect(made.map((i) => i.number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
  });

  it("don't undo each other's project changes", async () => {
    const w = await world();
    await Promise.all([
      ws.updateProject(w.admin.id, w.project.id, { visibility: "private" }),
      ws.updateProject(w.admin.id, w.project.id, { name: "Renamed" }),
    ]);
    const project = await one("select name, visibility from projectflow.projects");
    expect(project).toEqual({ name: "Renamed", visibility: "private" });
  });
});

describe("values Postgres is strict about", () => {
  it("accepts NULs, split emoji and unknown ids, and rejects impossible dates", async () => {
    const w = await world();
    const issue = await issues.createIssue(w.admin.id, w.project.id, { title: "a\0b", labels: ["x\0y"] });
    expect(issue.title).toBe("ab");
    // The 140-character preview cuts this emoji in half.
    await issues.addComment(w.admin.id, issue.id, `@ada ${"x".repeat(134)}🚀 done`);
    expect(await issues.listComments(w.admin.id, issue.id)).toHaveLength(1);
    expect(await status(() => issues.getIssueDetail(w.admin.id, "not-a-uuid"))).toBe(404);
    expect(await status(() => issues.updateIssue(w.admin.id, issue.id, { due_date: "2026-02-31" }))).toBe(
      400,
    );
    const dated = await issues.updateIssue(w.admin.id, issue.id, { due_date: "2028-02-29" });
    expect(dated.due_date).toBe("2028-02-29");
    expect(dated.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it("keeps timestamps in the order they were made", () => {
    const ticks = Array.from({ length: 50 }, now);
    expect(new Set(ticks).size).toBe(50);
    expect([...ticks].sort()).toEqual(ticks);
  });
});

describe("search", () => {
  it("ignores accents and punctuation, and ranks titles first", async () => {
    const w = await world();
    const make = (title: string, description = "") =>
      issues.createIssue(w.admin.id, w.project.id, { title, description });
    const inText = await make("Other", "the café menu");
    const inTitle = await make("Café login.tsx fails");
    const find = async (q: string) =>
      (await issues.searchIssues(w.admin.id, w.workspace.id, q)).map((r) => r.id);
    expect(await find("cafe")).toEqual([inTitle.id, inText.id]);
    expect(await find("CAFÉ men")).toEqual([inText.id]);
    expect(await find("tsx")).toEqual([inTitle.id]);
    for (const odd of ["'); drop", "a:* | b", "\\\\", "!!", "🚀🚀", "& |"]) {
      await expect(find(odd)).resolves.toBeInstanceOf(Array);
    }
  });
});

describe("who hears about a change", () => {
  it("is only the people who can see every project involved", async () => {
    const w = await world();
    await auth.setSignupMode(w.admin, "open");
    const bob = await auth.register({ email: "bob@example.com", password: "password1" });
    await ws.createInvite(w.admin.id, w.workspace.id, { email: "bob@example.com" });
    const bobRow = (await one<UserRow>("select * from projectflow.users where id = $1", [bob.id]))!;
    await ws.acceptInvite(bobRow, (await ws.myInvites(bobRow))[0].id);
    const secret = await ws.createProject(w.admin.id, w.workspace.id, {
      name: "Pay",
      key: "PAY",
      visibility: "private",
    });

    expect(await membersWhoCanSee(w.workspace.id, [w.project.id])).toEqual(new Set([w.admin.id, bob.id]));
    expect(await membersWhoCanSee(w.workspace.id, [w.project.id, secret.id])).toEqual(new Set([w.admin.id]));
  });
});

describe("MCP lists", () => {
  it("return finished issues, not pending promises", async () => {
    const w = await world();
    await issues.createIssue(w.admin.id, w.project.id, { title: "Mine", assignee_id: w.admin.id });
    const call = async (name: string, args: Record<string, unknown>) => {
      const reply = (await handleRpc(w.admin, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      })) as { result: { content: { text: string }[] } };
      return JSON.parse(reply.result.content[0].text);
    };
    const expected = [expect.objectContaining({ key: "MA-1", title: "Mine", assignee: "Ada" })];
    expect(await call("list_issues", { workspace: "acme", project: "MA" })).toEqual(expected);
    expect(await call("my_issues", { workspace: "acme" })).toEqual(expected);
  });
});

describe("backups", () => {
  it("restore everything into an empty database, and nothing into a used one", async () => {
    const w = await world();
    const parent = await issues.createIssue(w.admin.id, w.project.id, { title: "Parent", labels: ["bug"] });
    const child = await issues.createIssue(w.admin.id, w.project.id, {
      title: "Child 🚀",
      parent_id: parent.id,
      due_date: "2027-01-31",
    });
    await issues.addComment(w.admin.id, child.id, "hello");
    await auth.createSession(w.admin.id);
    const before = await issues.getIssueDetail(w.admin.id, child.id);
    const backup = await exportDatabase();
    await expect(restoreBackup(backup)).rejects.toThrow(/already has users/);

    await exec("drop schema projectflow cascade");
    await migrate();
    expect(await restoreBackup(backup)).toBeGreaterThan(10);
    expect(await issues.getIssueDetail(w.admin.id, child.id)).toEqual(before);
    expect(await issues.listComments(w.admin.id, child.id)).toHaveLength(1);
    expect(await issues.searchIssues(w.admin.id, w.workspace.id, "parent")).toHaveLength(1);
    expect((await auth.login({ email: "ada@example.com", password: "correct-horse" })).id).toBe(w.admin.id);
    expect(await many("select id from projectflow.sessions")).toEqual([]);
    expect((await issues.createIssue(w.admin.id, w.project.id, { title: "Next" })).number).toBe(3);
  });
});
