<div align="center">

# ⚡ ProjectFlow

**A fast, keyboard-first project management tool — think Linear × Jira.**

Built with Next.js 16, TypeScript, Tailwind v4, shadcn/ui, and Supabase
(Auth · Postgres + Row-Level Security · Realtime).

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-3ECF8E?logo=supabase&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)

</div>

![Kanban board](docs/screenshots/board.png)

---

## Highlights

- 🔐 **Auth & multi-tenancy** — email/password auth; workspaces with role-based
  access (owner / admin / member / viewer) enforced by Postgres **Row-Level
  Security**, not application code.
- 🗂️ **Projects & issues** — issues carry status, priority, assignee, labels,
  due date, story points, subtasks, blocking **dependencies**, and time
  tracking. Issue keys (`MA-42`) are numbered atomically by a database trigger.
- 🧲 **Kanban board** — drag and drop between columns (mouse **and** keyboard),
  with **live updates** for everyone via Supabase Realtime.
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
| Backend | **Supabase** — Auth, Postgres (RLS), Realtime |
| Hosting | **Vercel** |

There is **no custom backend server**. The browser talks to Supabase directly,
and every access rule lives in SQL policies.

---

## Getting started

### 1. Install

```bash
npm install
```

### 2. Environment

Copy `.env.example` to `.env.local` and add your Supabase anon (publishable)
key from **Project Settings → API**:

```env
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon / publishable key>
```

Until these are set, every route redirects to `/setup` with instructions.

### 3. Database

Apply the migrations in `supabase/migrations/` **in order** — via the Supabase
dashboard SQL editor, the Supabase MCP, or the CLI:

| File | What it creates |
| --- | --- |
| `00001_init.sql` | tables, indexes, triggers (issue numbering, activity log, `updated_at`, profile-on-signup) |
| `00002_rls.sql` | row-level-security policies + `create_workspace` / `accept_workspace_invite` RPCs |
| `00003_realtime.sql` | realtime publication for issues & comments |
| `00004_security_hardening.sql` | pinned `search_path`, extension schema, RPC grants |

### 4. Run

```bash
npm run dev        # http://localhost:3000
```

Sign up, create a workspace, add a project, and start filing issues.

> **Tip:** Supabase enables email confirmation by default. For local demos,
> turn it off under **Authentication → Sign In / Providers → Email**.

---

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | dev server (Turbopack) |
| `npm run build` | production build |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | typecheck |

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

- **RLS is the authorization layer.** Workspace membership gates every row;
  `security definer` helper functions (`is_workspace_member`, `workspace_role`,
  …) avoid recursive policy lookups. Changing who-can-see-what means editing
  `supabase/migrations/00002_rls.sql`, not TypeScript.
- **Sessions** are refreshed and routes guarded in `src/proxy.ts` (Next 16's
  renamed middleware).
- **Data layer.** React Query hooks in `src/hooks/` wrap every Supabase read and
  write. Board and inline edits are **optimistic with rollback**; Supabase
  `postgres_changes` subscriptions invalidate the cache so every open client
  converges in real time.
- **Issue numbers** (`MA-1`, `MA-2`, …) come from a `BEFORE INSERT` trigger that
  bumps `projects.next_issue_number` atomically — no client-side race.

```
src/
├── app/
│   ├── (auth)/                     login · register (+ brand panel)
│   ├── (app)/[workspaceSlug]/      dashboard · projects · analytics · members · settings
│   ├── onboarding/  setup/  auth/callback/
│   └── proxy.ts                    session refresh + route guards
├── components/
│   ├── board/  issues/  project/  analytics/   feature UIs
│   └── ui/                         shadcn primitives
├── hooks/                          React Query data hooks (+ realtime)
├── lib/                            supabase clients · types · smart defaults
└── stores/                         Zustand UI state
supabase/migrations/                schema · RLS · realtime · hardening
```

---

## Deploy (Vercel)

1. Push to GitHub and import the repo in Vercel.
2. Set **Root Directory** to `projectflow` (if the repo root is the parent).
3. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. In Supabase **Authentication → URL Configuration**, add your Vercel URL so
   email links and OAuth redirects resolve.

---

<div align="center">
Built with Next.js 16 &amp; Supabase.
</div>
