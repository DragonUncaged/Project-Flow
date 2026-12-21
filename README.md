<div align="center">

# ⚡ ProjectFlow

**A fast, keyboard-first project management tool — think Linear × Jira.**

Self-hosted in **one Docker container** with **one data volume**: Next.js 16,
TypeScript, Tailwind v4, shadcn/ui and an embedded SQLite database.

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-embedded-003B57?logo=sqlite&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-one%20container-2496ED?logo=docker&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)

</div>

![Kanban board](docs/screenshots/board.png)

---

## Run it

```bash
docker build -t projectflow .
docker run -d --name projectflow -p 3000:3000 -v projectflow-data:/data projectflow
```

Or `docker compose up -d`. Open http://localhost:3000: the first visit shows a
setup page that creates the **server admin** account and your first workspace.
After that, sign-up is invite only (the admin can open it under
**Settings → Server**).

Everything lives in the `/data` volume: the database (`projectflow.db`) and
nightly backups (`backups/`, newest 7 kept). No other services, no env vars
required.

| Task | How |
| --- | --- |
| Back up now | Settings → Server → **Download backup**, or copy `/data/backups/*.db` |
| Restore | Stop the container, put a backup in the volume as `projectflow.db`, start it |
| Upgrade | Pull or rebuild the image and restart; pending migrations run on start, after an automatic backup |
| HTTPS | Put any reverse proxy (Caddy, nginx, Traefik) in front of port 3000 |
| Health check | `GET /api/health` (used by the image's `HEALTHCHECK`) |

Optional settings are in [`.env.example`](.env.example). If you bind-mount a
host folder instead of a named volume, make it writable by UID 1000
(`chown 1000 ./data`).

---

## Highlights

- 🔐 **Auth & multi-tenancy** — built-in email/password accounts (scrypt
  hashes, httpOnly session cookies); workspaces with role-based access
  (owner / admin / member / viewer) checked on the server for every request.
- 🛠️ **Server admin** — first-run setup, invite-only or open sign-up, one-click
  database backup.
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
| Database | **SQLite** via better-sqlite3 (WAL mode), file in `DATA_DIR` |
| API & auth | Next.js route handlers under `/api`, built-in sessions |
| Live updates | Server-Sent Events (`/api/events`) |
| Hosting | **Docker**, one container (`output: "standalone"`) |

---

## Develop

```bash
npm install
npm run dev        # http://localhost:3000, database in ./data
```

The first visit opens `/setup`. Delete `./data` to start over.

---

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | dev server (Turbopack) |
| `npm run build` | production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | typecheck |
| `npm test` | server tests (permissions, accounts, issues) |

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
  admins manage people, and the owner can't be demoted or removed. These are
  the rules the old Postgres row-level-security policies enforced, with tests in
  `tests/server.test.ts`.
- **Locked columns.** Updates only touch an allow-list of fields, so an issue's
  reporter, number or project can't be rewritten through the API.
- **Schema & migrations** are in `src/server/schema.ts`, applied on start
  (`src/instrumentation.ts`) and tracked with SQLite's `user_version`.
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
Built with Next.js 16 &amp; SQLite.
</div>
