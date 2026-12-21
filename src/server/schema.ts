/**
 * SQLite schema, applied in order on start-up. Each entry runs once; the
 * index of the last applied entry is kept in `PRAGMA user_version`.
 *
 * Never edit an entry that has shipped: append a new one instead.
 */
export const MIGRATIONS: string[] = [
  /* 1: initial schema (ported from supabase/migrations 00001–00005) */ `
  create table users (
    id text primary key,
    email text not null unique collate nocase,
    password_hash text not null,
    full_name text not null default '',
    avatar_url text,
    is_instance_admin integer not null default 0,
    created_at text not null,
    updated_at text not null
  );

  create table sessions (
    id text primary key,          -- sha256 of the cookie token
    user_id text not null references users (id) on delete cascade,
    expires_at text not null,
    created_at text not null
  );
  create index idx_sessions_user on sessions (user_id);

  create table settings (
    key text primary key,
    value text not null
  );

  create table workspaces (
    id text primary key,
    name text not null check (length(name) between 1 and 100),
    slug text not null unique,
    logo_url text,
    created_by text not null references users (id),
    created_at text not null,
    updated_at text not null
  );

  create table workspace_members (
    id text primary key,
    workspace_id text not null references workspaces (id) on delete cascade,
    user_id text not null references users (id) on delete cascade,
    role text not null default 'member' check (role in ('owner', 'admin', 'member', 'viewer')),
    joined_at text not null,
    unique (workspace_id, user_id)
  );
  create index idx_workspace_members_user on workspace_members (user_id);

  create table workspace_invites (
    id text primary key,
    workspace_id text not null references workspaces (id) on delete cascade,
    email text not null collate nocase,
    role text not null default 'member' check (role in ('admin', 'member', 'viewer')),
    invited_by text not null references users (id),
    created_at text not null,
    unique (workspace_id, email)
  );

  create table projects (
    id text primary key,
    workspace_id text not null references workspaces (id) on delete cascade,
    key text not null,
    name text not null check (length(name) between 1 and 100),
    description text,
    status text not null default 'active' check (status in ('active', 'archived')),
    lead_id text references users (id) on delete set null,
    next_issue_number integer not null default 1,
    created_at text not null,
    updated_at text not null,
    unique (workspace_id, key)
  );
  create index idx_projects_workspace on projects (workspace_id);

  create table issues (
    id text primary key,
    project_id text not null references projects (id) on delete cascade,
    number integer not null,
    title text not null check (length(title) between 1 and 255),
    description text not null default '',
    status text not null default 'todo'
      check (status in ('backlog', 'todo', 'in_progress', 'in_review', 'done')),
    priority text not null default 'medium'
      check (priority in ('urgent', 'high', 'medium', 'low')),
    assignee_id text references users (id) on delete set null,
    reporter_id text not null references users (id),
    labels text not null default '[]',
    due_date text,
    story_points integer check (story_points between 0 and 100),
    parent_id text references issues (id) on delete cascade,
    sort_order real not null default 0,
    completed_at text,
    created_at text not null,
    updated_at text not null,
    unique (project_id, number)
  );
  create index idx_issues_project on issues (project_id, sort_order);
  create index idx_issues_assignee on issues (assignee_id);
  create index idx_issues_parent on issues (parent_id);

  create table comments (
    id text primary key,
    issue_id text not null references issues (id) on delete cascade,
    author_id text not null references users (id) on delete cascade,
    body text not null check (length(body) between 1 and 10000),
    edited integer not null default 0,
    created_at text not null,
    updated_at text not null
  );
  create index idx_comments_issue on comments (issue_id, created_at);

  create table issue_links (
    id text primary key,
    source_issue_id text not null references issues (id) on delete cascade,
    target_issue_id text not null references issues (id) on delete cascade,
    link_type text not null default 'blocks' check (link_type in ('blocks', 'relates_to', 'duplicates')),
    created_by text not null references users (id),
    created_at text not null,
    unique (source_issue_id, target_issue_id, link_type),
    check (source_issue_id <> target_issue_id)
  );
  create index idx_issue_links_source on issue_links (source_issue_id);
  create index idx_issue_links_target on issue_links (target_issue_id);

  create table time_entries (
    id text primary key,
    issue_id text not null references issues (id) on delete cascade,
    user_id text not null references users (id) on delete cascade,
    minutes integer not null check (minutes between 1 and 1440),
    note text,
    created_at text not null
  );
  create index idx_time_entries_issue on time_entries (issue_id);

  create table activities (
    id text primary key,
    workspace_id text not null references workspaces (id) on delete cascade,
    project_id text references projects (id) on delete cascade,
    issue_id text references issues (id) on delete cascade,
    actor_id text not null references users (id),
    action text not null,
    details text not null default '{}',
    created_at text not null
  );
  create index idx_activities_workspace on activities (workspace_id, created_at desc);
  `,
];
