/**
 * Postgres schema, applied in order on start-up. Each entry is a list of
 * statements that runs once; applied versions are kept in
 * `projectflow.schema_migrations`.
 *
 * Never edit an entry that has shipped: append a new one instead.
 */
export const TABLES = [
  "users",
  "sessions",
  "settings",
  "workspaces",
  "workspace_members",
  "workspace_invites",
  "projects",
  "project_members",
  "project_statuses",
  "labels",
  "issues",
  "comments",
  "issue_links",
  "time_entries",
  "activities",
  "api_keys",
  "webhooks",
  "issue_subscribers",
  "notifications",
  "attachments",
  "saved_views",
  "automation_rules",
] as const;

export const MIGRATIONS: string[][] = [
  /* 1: everything the SQLite version had at its schema 4 */ [
    `create schema if not exists projectflow`,

    `create table projectflow.schema_migrations (
      version integer primary key,
      applied_at timestamptz not null default now()
    )`,

    `create table projectflow.users (
      id text primary key,
      email text not null unique check (email = lower(email)),
      password_hash text not null,
      full_name text not null default '',
      avatar_url text,
      is_instance_admin boolean not null default false,
      created_at timestamptz not null,
      updated_at timestamptz not null
    )`,

    `create table projectflow.sessions (
      id text primary key,          -- sha256 of the cookie token
      user_id text not null references projectflow.users (id) on delete cascade,
      expires_at timestamptz not null,
      created_at timestamptz not null
    )`,
    `create index idx_sessions_user on projectflow.sessions (user_id)`,

    `create table projectflow.settings (
      key text primary key,
      value text not null
    )`,

    `create table projectflow.workspaces (
      id text primary key,
      name text not null check (length(name) between 1 and 100),
      slug text not null unique,
      logo_url text,
      created_by text not null references projectflow.users (id),
      created_at timestamptz not null,
      updated_at timestamptz not null
    )`,

    `create table projectflow.workspace_members (
      id text primary key,
      workspace_id text not null references projectflow.workspaces (id) on delete cascade,
      user_id text not null references projectflow.users (id) on delete cascade,
      role text not null default 'member' check (role in ('owner', 'admin', 'member', 'viewer')),
      joined_at timestamptz not null,
      unique (workspace_id, user_id)
    )`,
    `create index idx_workspace_members_user on projectflow.workspace_members (user_id)`,

    `create table projectflow.workspace_invites (
      id text primary key,
      workspace_id text not null references projectflow.workspaces (id) on delete cascade,
      email text not null check (email = lower(email)),
      role text not null default 'member' check (role in ('admin', 'member', 'viewer')),
      invited_by text not null references projectflow.users (id),
      created_at timestamptz not null,
      unique (workspace_id, email)
    )`,

    `create table projectflow.projects (
      id text primary key,
      workspace_id text not null references projectflow.workspaces (id) on delete cascade,
      key text not null,
      name text not null check (length(name) between 1 and 100),
      description text,
      status text not null default 'active' check (status in ('active', 'archived')),
      visibility text not null default 'workspace' check (visibility in ('workspace', 'private')),
      lead_id text references projectflow.users (id) on delete set null,
      next_issue_number integer not null default 1,
      created_at timestamptz not null,
      updated_at timestamptz not null,
      unique (workspace_id, key)
    )`,

    `create table projectflow.project_members (
      project_id text not null references projectflow.projects (id) on delete cascade,
      user_id text not null references projectflow.users (id) on delete cascade,
      created_at timestamptz not null,
      primary key (project_id, user_id)
    )`,
    `create index idx_project_members_user on projectflow.project_members (user_id)`,

    `create table projectflow.project_statuses (
      id text primary key,
      project_id text not null references projectflow.projects (id) on delete cascade,
      key text not null,
      name text not null check (length(name) between 1 and 40),
      category text not null check (category in ('backlog', 'unstarted', 'started', 'completed', 'canceled')),
      color text not null,
      position double precision not null,
      unique (project_id, key)
    )`,
    `create index idx_project_statuses_project on projectflow.project_statuses (project_id, position)`,

    `create table projectflow.labels (
      id text primary key,
      workspace_id text not null references projectflow.workspaces (id) on delete cascade,
      name text not null check (length(name) between 1 and 40),
      color text not null default '#9a9a96',
      created_at timestamptz not null,
      unique (workspace_id, name)
    )`,

    `create table projectflow.issues (
      id text primary key,
      project_id text not null references projectflow.projects (id) on delete cascade,
      number integer not null,
      title text not null check (length(title) between 1 and 255),
      description text not null default '',
      status text not null default 'todo',
      priority text not null default 'medium'
        check (priority in ('urgent', 'high', 'medium', 'low', 'none')),
      assignee_id text references projectflow.users (id) on delete set null,
      reporter_id text not null references projectflow.users (id),
      labels jsonb not null default '[]',
      due_date date,
      story_points integer check (story_points between 0 and 100),
      parent_id text references projectflow.issues (id) on delete cascade,
      sort_order double precision not null default 0,
      completed_at timestamptz,
      created_at timestamptz not null,
      updated_at timestamptz not null,
      unique (project_id, number)
    )`,
    `create index idx_issues_project on projectflow.issues (project_id, sort_order)`,
    `create index idx_issues_assignee on projectflow.issues (assignee_id)`,
    `create index idx_issues_parent on projectflow.issues (parent_id)`,

    // Search text: accents dropped and punctuation split, titles weighted above
    // descriptions. searchTerms() in issues.ts prepares queries the same way.
    `create function projectflow.issue_search(title text, description text) returns tsvector
      language sql immutable parallel safe
      return setweight(to_tsvector('simple'::regconfig, regexp_replace(regexp_replace(
               normalize(title, NFKD), '[\\u0300-\\u036f]', '', 'g'), '[!-/:-@\\[-\`{-~]+', ' ', 'g')), 'A')
          || setweight(to_tsvector('simple'::regconfig, regexp_replace(regexp_replace(
               normalize(description, NFKD), '[\\u0300-\\u036f]', '', 'g'), '[!-/:-@\\[-\`{-~]+', ' ', 'g')), 'B')`,
    `create index idx_issues_search on projectflow.issues
      using gin (projectflow.issue_search(title, description))`,

    `create table projectflow.comments (
      id text primary key,
      issue_id text not null references projectflow.issues (id) on delete cascade,
      author_id text not null references projectflow.users (id) on delete cascade,
      body text not null check (length(body) between 1 and 10000),
      edited boolean not null default false,
      created_at timestamptz not null,
      updated_at timestamptz not null
    )`,
    `create index idx_comments_issue on projectflow.comments (issue_id, created_at)`,

    `create table projectflow.issue_links (
      id text primary key,
      source_issue_id text not null references projectflow.issues (id) on delete cascade,
      target_issue_id text not null references projectflow.issues (id) on delete cascade,
      link_type text not null default 'blocks' check (link_type in ('blocks', 'relates_to', 'duplicates')),
      created_by text not null references projectflow.users (id),
      created_at timestamptz not null,
      unique (source_issue_id, target_issue_id, link_type),
      check (source_issue_id <> target_issue_id)
    )`,
    `create index idx_issue_links_target on projectflow.issue_links (target_issue_id)`,

    `create table projectflow.time_entries (
      id text primary key,
      issue_id text not null references projectflow.issues (id) on delete cascade,
      user_id text not null references projectflow.users (id) on delete cascade,
      minutes integer not null check (minutes between 1 and 1440),
      note text,
      created_at timestamptz not null
    )`,
    `create index idx_time_entries_issue on projectflow.time_entries (issue_id)`,

    `create table projectflow.activities (
      id text primary key,
      workspace_id text not null references projectflow.workspaces (id) on delete cascade,
      project_id text references projectflow.projects (id) on delete cascade,
      issue_id text references projectflow.issues (id) on delete cascade,
      actor_id text not null references projectflow.users (id),
      action text not null,
      details jsonb not null default '{}',
      created_at timestamptz not null
    )`,
    `create index idx_activities_workspace on projectflow.activities (workspace_id, created_at desc)`,
    `create index idx_activities_issue on projectflow.activities (issue_id)`,

    `create table projectflow.api_keys (
      id text primary key,
      user_id text not null references projectflow.users (id) on delete cascade,
      name text not null,
      token_hash text not null unique,
      prefix text not null,
      created_at timestamptz not null,
      last_used_at timestamptz
    )`,
    `create index idx_api_keys_user on projectflow.api_keys (user_id)`,

    `create table projectflow.webhooks (
      id text primary key,
      workspace_id text not null references projectflow.workspaces (id) on delete cascade,
      url text not null,
      kind text not null default 'json' check (kind in ('json', 'ntfy')),
      secret text not null,
      active boolean not null default true,
      created_by text not null references projectflow.users (id),
      created_at timestamptz not null,
      last_status text
    )`,
    `create index idx_webhooks_workspace on projectflow.webhooks (workspace_id)`,

    `create table projectflow.issue_subscribers (
      issue_id text not null references projectflow.issues (id) on delete cascade,
      user_id text not null references projectflow.users (id) on delete cascade,
      primary key (issue_id, user_id)
    )`,

    `create table projectflow.notifications (
      id text primary key,
      user_id text not null references projectflow.users (id) on delete cascade,
      workspace_id text not null references projectflow.workspaces (id) on delete cascade,
      issue_id text references projectflow.issues (id) on delete cascade,
      actor_id text references projectflow.users (id) on delete set null,
      kind text not null,
      data jsonb not null default '{}',
      read_at timestamptz,
      created_at timestamptz not null
    )`,
    `create index idx_notifications_user on projectflow.notifications (user_id, created_at desc)`,
    `create index idx_notifications_issue on projectflow.notifications (issue_id)`,

    `create table projectflow.attachments (
      id text primary key,
      issue_id text not null references projectflow.issues (id) on delete cascade,
      uploader_id text not null references projectflow.users (id),
      filename text not null,
      mime text not null,
      size bigint not null,
      created_at timestamptz not null
    )`,
    `create index idx_attachments_issue on projectflow.attachments (issue_id)`,

    `create table projectflow.saved_views (
      id text primary key,
      workspace_id text not null references projectflow.workspaces (id) on delete cascade,
      user_id text not null references projectflow.users (id) on delete cascade,
      name text not null check (length(name) between 1 and 60),
      filters jsonb not null default '{}',
      shared boolean not null default false,
      created_at timestamptz not null
    )`,
    `create index idx_saved_views_workspace on projectflow.saved_views (workspace_id)`,

    `create table projectflow.automation_rules (
      id text primary key,
      project_id text not null references projectflow.projects (id) on delete cascade,
      trigger text not null check (trigger in ('issue_created', 'status_changed')),
      trigger_value text,
      action text not null check (action in ('assign_actor', 'assign_user', 'set_priority', 'add_label', 'set_status')),
      action_value text,
      enabled boolean not null default true,
      created_by text not null references projectflow.users (id),
      created_at timestamptz not null
    )`,
    `create index idx_automation_rules_project on projectflow.automation_rules (project_id)`,
  ],
];
