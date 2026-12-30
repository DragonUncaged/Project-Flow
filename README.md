<div align="center">

# ⚡ ProjectFlow

**A fast, keyboard-first project management tool — think Linear × Jira.**

The app runs in **one Docker container** and keeps its data in **Supabase** (or any
Postgres): Next.js 16, TypeScript, Tailwind v4 and shadcn/ui.

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres-3FCF8E?logo=supabase&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-one%20container-2496ED?logo=docker&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)

</div>

![Kanban board](docs/screenshots/board.png)

---

## Run it

1. In [Supabase](https://supabase.com/dashboard), open your project, click
   **Connect** and copy the **Session pooler** connection string (port 5432). The
   direct connection needs IPv6, which Docker usually lacks.
2. Put it in `.env` with your database password filled in. Percent-encode special
   characters in the password (`#` is `%23`, `@` is `%40`, `/` is `%2F`):

   ```bash
   cp .env.example .env      # then edit DATABASE_URL
   ```

3. Start it:

   ```bash
   docker compose up -d --build
   ```

The tables are created on first start, in their own `projectflow` schema. Nothing
else in the Supabase project is touched, and Supabase's public Data API can't reach
them. For the best speed, run the container in or near the project's region.

Open http://localhost:3000: the first visit shows a setup page that creates the **server admin** account and your first workspace.
After that, sign-up is invite only (the admin can open it under
**Settings → Server**).

The `/data` volume holds attachments (`uploads/`) and nightly database backups
(`backups/`, newest 7 kept). Attachments are not in the database backup, so back up
the volume too.

| Task | How |
| --- | --- |
| Back up now | Settings → Server → **Download backup**, or copy `/data/backups/*.json.gz` |
| Restore | Point `DATABASE_URL` at an empty database, set `RESTORE_FROM=/data/backups/<file>` and start. It never writes to a database that already has users |
| Verify the database's certificate | Download it from Supabase (Database settings → SSL configuration) and set `DATABASE_CA_CERT` to its path. Without it, connections are encrypted but the server's identity isn't checked |
| Upgrade | Pull or rebuild the image and restart; pending migrations run on start, after an automatic backup |
| HTTPS | Put any reverse proxy (Caddy, nginx, Traefik) in front of port 3000 |
| Health check | `GET /api/health` (used by the image's `HEALTHCHECK`) |

For scripted installs, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (plus optional
`ADMIN_NAME` and `WORKSPACE_NAME`) and the admin is created on first start, so
the setup page is skipped. Optional settings are in [`.env.example`](.env.example). If you bind-mount a
host folder instead of a named volume, make it writable by UID 1000
(`chown 1000 ./data`).

---

## Highlights

- 🔐 **Auth & multi-tenancy** — built-in email/password accounts (scrypt
  hashes, httpOnly session cookies); workspaces with role-based access
  (owner / admin / member / viewer) checked on the server for every request.
- 🛠️ **Server admin** — first-run setup (or env vars), invite-only or open
  sign-up, copyable invite links, one-click database backup.
- 📥 **Inbox** — assignments, `@mentions`, comments and status changes on
  issues you follow; follow or unfollow any issue.
- 📎 **Attachments** — files and screenshots on issues, stored in the data
  volume.
- 🔎 **Search** — full-text over titles and descriptions, or jump by key (`MA-12`).
- 👁️ **My issues, saved views and a calendar** — save any list filter as a
  private or shared view; see due dates on a month grid.
- ⚙️ **Automations** — per-project rules such as "when an issue moves to In
  progress, assign it to whoever moved it".
- 🔌 **API, webhooks and MCP** — personal API keys, signed JSON webhooks or
  ntfy push alerts, and a built-in MCP server for AI assistants.
- 🔒 **Private projects** — keep a project to the people you add (like a
  Linear team); workspace admins can always see everything.
- 🏷️ **Labels with colours** — shared across the workspace; renaming or
  deleting one updates every issue.
- 🔁 **Custom workflows** — each project has its own statuses (add, rename,
  recolour, reorder, delete), grouped into backlog, not started, in progress,
  completed and canceled; plus a "No priority" option.
- 🗂️ **Projects & issues** — issues carry status, priority, assignee, labels,
  due date, story points, subtasks, blocking **dependencies**, and time
  tracking. Issue keys (`MA-42`) are numbered atomically in one transaction.
- 🧲 **Kanban board** — drag and drop between columns (mouse **and** keyboard),
  with **live updates** for everyone (Server-Sent Events from the same server).
- 📋 **List view** — sortable columns, filters (status / priority / assignee /
  label), text search, and `J`/`K` row navigation.
- ⌨️ **Keyboard-first** — a `⌘K` command palette that searches issues and jumps
  anywhere, plus shortcuts for every common action.
- 🧠 **Smart defaults** — suggests labels from the issue text and an assignee
  from team history and current workload.
- 📊 **Analytics** — status, priority, workload, and a created-vs-completed
  trend, with a colour palette validated for contrast and colour-blindness.
- 🌗 **Light & dark mode** throughout.

---

## Screens

| Dashboard | Kanban board |
| --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Board](docs/screenshots/board.png) |

| List view | Issue detail |
| --- | --- |
| ![List view](docs/screenshots/list.png) | ![Issue detail](docs/screenshots/issue-detail.png) |

| Analytics | Command palette |
| --- | --- |
| ![Analytics](docs/screenshots/analytics.png) | ![Command palette](docs/screenshots/command-palette.png) |

<div align="center">

![Login](docs/screenshots/login.png)

</div>

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Framework | **Next.js 16** (App Router; `src/proxy.ts` replaces middleware) |
| Language | **TypeScript** (strict) |
| UI | **Tailwind CSS v4** + **shadcn/ui** (Radix) + **lucide-react** |
| Server state | **React Query** |
| Client state | **Zustand** |
| Drag & drop | **dnd-kit** |
| Charts | **Recharts** |
| Database | **Supabase** Postgres through `pg`, in the `projectflow` schema |
| API & auth | Next.js route handlers under `/api`, built-in sessions |
| Live updates | Server-Sent Events (`/api/events`) |
| Hosting | **Docker**, one container (`output: "standalone"`) |

---

## Develop

```bash
npm install
DATABASE_URL=postgresql://localhost:5432/projectflow npm run dev   # http://localhost:3000
```

Use a local Postgres 14 or later (`createdb projectflow`), not your live Supabase
project: the server applies new migrations when it starts. The first visit opens
`/setup`.

---

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | dev server (Turbopack) |
| `npm run build` | production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | typecheck |
| `npm test` | server tests on an in-process Postgres; set `TEST_DATABASE_URL` to use a real one (its data is deleted) |

---

## API and MCP

Create a key under **Settings → API keys** and send it as
`Authorization: Bearer pf_…`. Every route under `/api` (see
`src/server/router.ts`) works with a key and follows your workspace role.

The MCP server lives at `/api/mcp` in the same container. For Claude Code:

```bash
claude mcp add --transport http projectflow https://pm.example.com/api/mcp \
  --header "Authorization: Bearer pf_your_key"
```

Tools: `list_workspaces`, `list_projects`, `list_issues`, `my_issues`,
`search_issues`, `get_issue`, `create_issue`, `update_issue`, `add_comment`.

Webhooks (**Settings → Webhooks and alerts**, workspace admins) send
`issue.created`, `issue.updated`, `issue.deleted` and `comment.created`. JSON
webhooks carry `X-ProjectFlow-Signature: sha256=<HMAC of the body with your
signing secret>`; ntfy webhooks post a one-line message to the topic URL.

---

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `⌘K` | Command palette (search issues, navigate, run actions) |
| `C` | New issue |
| `G` then `D` / `P` / `A` / `M` | Go to Dashboard / Projects / Analytics / Members |
| `G` then `B` / `L` | Board / List (inside a project) |
| `J` / `K` | Move between rows in the list view |
| Space + arrows | Move a card between board columns |
| `?` | Show all shortcuts |

---

## Architecture

- **One process.** The Next.js server renders pages, serves the JSON API
  (`src/app/api/[...path]` → `src/server/router.ts`) and streams live updates.
- **Permissions** live in `src/server/permissions.ts`; every function in
  `src/server/workspaces.ts` and `src/server/issues.ts` checks them before it
  reads or writes. Non-members get a 404, viewers can't write, only owners and
  admins manage people, and the owner can't be demoted or removed. Tests are in
  `tests/server.test.ts` and `tests/private.test.ts`.
- **Locked columns.** Updates only touch an allow-list of fields, so an issue's
  reporter, number or project can't be rewritten through the API.
- **Schema & migrations** are in `src/server/schema.ts`, applied on start
  (`src/instrumentation.ts`) and tracked in `projectflow.schema_migrations`.
- **Database access** goes through `src/server/db.ts`. The app signs in as the
  database owner and does its own permission checks, so row-level security isn't
  used. Every query and check is async; ESLint fails on one that isn't awaited.
- **Transactions.** Changes that belong together commit together, and live updates
  and webhooks go out only after the commit.
- **Live updates.** Each change publishes topic names (`project:<id>`,
  `issue:<id>`, …) on an in-process event bus; `/api/events` forwards them only
  to members of that workspace, and the browser refetches through the normal
  API (`src/hooks/use-live.ts`).
- **CSRF.** Mutations must be same-origin JSON; session cookies are
  `SameSite=Lax` and `httpOnly`.

```
src/
├── app/
│   ├── (auth)/                     login · register (+ brand panel)
│   ├── (app)/[workspaceSlug]/      dashboard · projects · analytics · members · settings
│   ├── api/                        JSON API, live events, backup download
│   ├── onboarding/  setup/
│   └── proxy.ts                    route guard (redirects to /login)
├── components/
│   ├── board/  issues/  project/  analytics/   feature UIs
│   └── ui/                         shadcn primitives
├── hooks/                          React Query data hooks (+ live updates)
├── lib/                            API client · types · smart defaults
├── server/                         database, auth, permissions, services
└── stores/                         Zustand UI state
tests/                              server tests (vitest)
```

---


<div align="center">
Built with Next.js 16 &amp; Supabase.
</div>
