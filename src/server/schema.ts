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
  /* 2: API keys, webhooks, notifications, attachments, views, automations, search */ `
  create table api_keys (
    id text primary key,
    user_id text not null references users (id) on delete cascade,
    name text not null,
    token_hash text not null unique,
    prefix text not null,
    created_at text not null,
    last_used_at text
  );
  create index idx_api_keys_user on api_keys (user_id);

  create table webhooks (
    id text primary key,
    workspace_id text not null references workspaces (id) on delete cascade,
    url text not null,
    kind text not null default 'json' check (kind in ('json', 'ntfy')),
    secret text not null,
    active integer not null default 1,
    created_by text not null references users (id),
    created_at text not null,
    last_status text
  );
  create index idx_webhooks_workspace on webhooks (workspace_id);

  create table issue_subscribers (
    issue_id text not null references issues (id) on delete cascade,
    user_id text not null references users (id) on delete cascade,
    primary key (issue_id, user_id)
  );

  create table notifications (
    id text primary key,
    user_id text not null references users (id) on delete cascade,
    workspace_id text not null references workspaces (id) on delete cascade,
    issue_id text references issues (id) on delete cascade,
    actor_id text references users (id) on delete set null,
    kind text not null,
    data text not null default '{}',
    read_at text,
    created_at text not null
  );
  create index idx_notifications_user on notifications (user_id, created_at desc);

  create table attachments (
    id text primary key,
    issue_id text not null references issues (id) on delete cascade,
    uploader_id text not null references users (id),
    filename text not null,
    mime text not null,
    size integer not null,
    created_at text not null
  );
  create index idx_attachments_issue on attachments (issue_id);

  create table saved_views (
    id text primary key,
    workspace_id text not null references workspaces (id) on delete cascade,
    user_id text not null references users (id) on delete cascade,
    name text not null check (length(name) between 1 and 60),
    filters text not null default '{}',
    shared integer not null default 0,
    created_at text not null
  );
  create index idx_saved_views_workspace on saved_views (workspace_id);

  create table automation_rules (
    id text primary key,
    project_id text not null references projects (id) on delete cascade,
    trigger text not null check (trigger in ('issue_created', 'status_changed')),
    trigger_value text,
    action text not null check (action in ('assign_actor', 'assign_user', 'set_priority', 'add_label', 'set_status')),
    action_value text,
    enabled integer not null default 1,
    created_by text not null references users (id),
    created_at text not null
  );
  create index idx_automation_rules_project on automation_rules (project_id);

  create virtual table issues_fts using fts5 (
    title, description, content = 'issues', content_rowid = 'rowid', tokenize = 'unicode61 remove_diacritics 2'
  );
  insert into issues_fts (rowid, title, description) select rowid, title, description from issues;
  create trigger issues_fts_insert after insert on issues begin
    insert into issues_fts (rowid, title, description) values (new.rowid, new.title, new.description);
  end;
  create trigger issues_fts_delete after delete on issues begin
    insert into issues_fts (issues_fts, rowid, title, description) values ('delete', old.rowid, old.title, old.description);
  end;
  create trigger issues_fts_update after update of title, description on issues begin
    insert into issues_fts (issues_fts, rowid, title, description) values ('delete', old.rowid, old.title, old.description);
    insert into issues_fts (rowid, title, description) values (new.rowid, new.title, new.description);
  end;
  `,
  /* 3: per-project workflow statuses; "No priority"; issues table rebuilt to drop the fixed status list */ `
  create table project_statuses (
    id text primary key,
    project_id text not null references projects (id) on delete cascade,
    key text not null,
    name text not null check (length(name) between 1 and 40),
    category text not null check (category in ('backlog', 'unstarted', 'started', 'completed', 'canceled')),
    color text not null,
    position real not null,
    unique (project_id, key)
  );
  create index idx_project_statuses_project on project_statuses (project_id, position);

  insert into project_statuses (id, project_id, key, name, category, color, position)
  select lower(hex(randomblob(16))), p.id, d.key, d.name, d.category, d.color, d.position
  from projects p cross join (
    select 'backlog' as key, 'Backlog' as name, 'backlog' as category, '#6B7280' as color, 1 as position
    union all select 'todo', 'Todo', 'unstarted', '#64748B', 2
    union all select 'in_progress', 'In Progress', 'started', '#3B82F6', 3
    union all select 'in_review', 'In Review', 'started', '#8B5CF6', 4
    union all select 'done', 'Done', 'completed', '#10B981', 5
    union all select 'canceled', 'Canceled', 'canceled', '#9CA3AF', 6
  ) d;

  create table issues_new (
    id text primary key,
    project_id text not null references projects (id) on delete cascade,
    number integer not null,
    title text not null check (length(title) between 1 and 255),
    description text not null default '',
    status text not null default 'todo',
    priority text not null default 'medium'
      check (priority in ('urgent', 'high', 'medium', 'low', 'none')),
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
  insert into issues_new (rowid, id, project_id, number, title, description, status, priority, assignee_id,
    reporter_id, labels, due_date, story_points, parent_id, sort_order, completed_at, created_at, updated_at)
  select rowid, id, project_id, number, title, description, status, priority, assignee_id,
    reporter_id, labels, due_date, story_points, parent_id, sort_order, completed_at, created_at, updated_at
  from issues;
  drop table issues;
  alter table issues_new rename to issues;
  create index idx_issues_project on issues (project_id, sort_order);
  create index idx_issues_assignee on issues (assignee_id);
  create index idx_issues_parent on issues (parent_id);
  create trigger issues_fts_insert after insert on issues begin
    insert into issues_fts (rowid, title, description) values (new.rowid, new.title, new.description);
  end;
  create trigger issues_fts_delete after delete on issues begin
    insert into issues_fts (issues_fts, rowid, title, description) values ('delete', old.rowid, old.title, old.description);
  end;
  create trigger issues_fts_update after update of title, description on issues begin
    insert into issues_fts (issues_fts, rowid, title, description) values ('delete', old.rowid, old.title, old.description);
    insert into issues_fts (rowid, title, description) values (new.rowid, new.title, new.description);
  end;
  `,
  /* 4: private projects with their own members, and workspace labels with colours */ `
  alter table projects add column visibility text not null default 'workspace'
    check (visibility in ('workspace', 'private'));

  create table project_members (
    project_id text not null references projects (id) on delete cascade,
    user_id text not null references users (id) on delete cascade,
    created_at text not null,
    primary key (project_id, user_id)
  );
  create index idx_project_members_user on project_members (user_id);

  create table labels (
    id text primary key,
    workspace_id text not null references workspaces (id) on delete cascade,
    name text not null check (length(name) between 1 and 40),
    color text not null default '#9a9a96',
    created_at text not null,
    unique (workspace_id, name)
  );

  -- Every label already used on an issue becomes a workspace label.
  insert or ignore into labels (id, workspace_id, name, color, created_at)
  select lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2)
           || '-a' || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
         p.workspace_id, j.value, '#9a9a96', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  from issues i join projects p on p.id = i.project_id, json_each(i.labels) j
  group by p.workspace_id, j.value;
  `,
  /* 5: Slack app: one connection per workspace, and links from Slack users to ProjectFlow users */ `
  create table slack_connections (
    workspace_id text primary key references workspaces (id) on delete cascade,
    team_id text unique,
    team_name text,
    signing_secret text not null,
    bot_token text,
    default_project_id text references projects (id) on delete set null,
    created_by text not null references users (id),
    created_at text not null,
    updated_at text not null
  );

  create table slack_user_links (
    team_id text not null,
    slack_user_id text not null,
    user_id text not null references users (id) on delete cascade,
    created_at text not null,
    primary key (team_id, slack_user_id)
  );

  -- Webhooks can now post to a Slack incoming webhook too.
  create table webhooks_new (
    id text primary key,
    workspace_id text not null references workspaces (id) on delete cascade,
    url text not null,
    kind text not null default 'json' check (kind in ('json', 'ntfy', 'slack')),
    secret text not null,
    active integer not null default 1,
    created_by text not null references users (id),
    created_at text not null,
    last_status text
  );
  insert into webhooks_new select id, workspace_id, url, kind, secret, active, created_by, created_at, last_status from webhooks;
  drop table webhooks;
  alter table webhooks_new rename to webhooks;
  create index idx_webhooks_workspace on webhooks (workspace_id);

  create table slack_link_codes (
    code_hash text primary key,
    team_id text not null,
    slack_user_id text not null,
    slack_user_name text,
    expires_at text not null
  );
  `,
];
