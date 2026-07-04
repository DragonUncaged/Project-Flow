-- ProjectFlow initial schema
-- Tables, indexes, and triggers. RLS lives in 00002_rls.sql.

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Profiles: public mirror of auth.users
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Workspaces & membership
-- ---------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  logo_url text,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member', 'viewer')),
  joined_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

create index idx_workspace_members_user on public.workspace_members (user_id);
create index idx_workspace_members_workspace on public.workspace_members (workspace_id);

create table public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null,
  role text not null default 'member' check (role in ('admin', 'member', 'viewer')),
  invited_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

create index idx_workspace_invites_email on public.workspace_invites (lower(email));

-- ---------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  key text not null check (key ~ '^[A-Z][A-Z0-9]{1,9}$'),
  name text not null check (char_length(name) between 1 and 100),
  description text,
  status text not null default 'active' check (status in ('active', 'archived')),
  lead_id uuid references public.profiles (id),
  next_issue_number integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, key)
);

create index idx_projects_workspace on public.projects (workspace_id);

-- ---------------------------------------------------------------------------
-- Issues
-- ---------------------------------------------------------------------------
create table public.issues (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  number integer not null,
  title text not null check (char_length(title) between 1 and 255),
  description text not null default '',
  status text not null default 'todo'
    check (status in ('backlog', 'todo', 'in_progress', 'in_review', 'done')),
  priority text not null default 'medium'
    check (priority in ('urgent', 'high', 'medium', 'low')),
  assignee_id uuid references public.profiles (id) on delete set null,
  reporter_id uuid not null references public.profiles (id),
  labels text[] not null default '{}',
  due_date date,
  story_points integer check (story_points between 0 and 100),
  parent_id uuid references public.issues (id) on delete cascade,
  sort_order double precision not null default 0,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, number)
);

create index idx_issues_project on public.issues (project_id);
create index idx_issues_assignee on public.issues (assignee_id);
create index idx_issues_status on public.issues (project_id, status);
create index idx_issues_parent on public.issues (parent_id);
create index idx_issues_title_trgm on public.issues using gin (title gin_trgm_ops);

-- Atomically assign per-project issue numbers.
create or replace function public.set_issue_number()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  update public.projects
  set next_issue_number = next_issue_number + 1
  where id = new.project_id
  returning next_issue_number - 1 into new.number;
  return new;
end;
$$;

create trigger issues_set_number
  before insert on public.issues
  for each row execute function public.set_issue_number();

-- Track completion time for cycle-time analytics.
create or replace function public.track_issue_completion()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'done' and old.status is distinct from 'done' then
    new.completed_at := now();
  elsif new.status <> 'done' then
    new.completed_at := null;
  end if;
  return new;
end;
$$;

create trigger issues_track_completion
  before update of status on public.issues
  for each row execute function public.track_issue_completion();

-- ---------------------------------------------------------------------------
-- Comments
-- ---------------------------------------------------------------------------
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.issues (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 10000),
  edited boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_comments_issue on public.comments (issue_id, created_at);

-- ---------------------------------------------------------------------------
-- Issue links (dependencies / relations)
-- ---------------------------------------------------------------------------
create table public.issue_links (
  id uuid primary key default gen_random_uuid(),
  source_issue_id uuid not null references public.issues (id) on delete cascade,
  target_issue_id uuid not null references public.issues (id) on delete cascade,
  link_type text not null default 'blocks' check (link_type in ('blocks', 'relates_to', 'duplicates')),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (source_issue_id, target_issue_id, link_type),
  check (source_issue_id <> target_issue_id)
);

create index idx_issue_links_source on public.issue_links (source_issue_id);
create index idx_issue_links_target on public.issue_links (target_issue_id);

-- ---------------------------------------------------------------------------
-- Time tracking
-- ---------------------------------------------------------------------------
create table public.time_entries (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.issues (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  minutes integer not null check (minutes between 1 and 24 * 60),
  note text,
  created_at timestamptz not null default now()
);

create index idx_time_entries_issue on public.time_entries (issue_id);

-- ---------------------------------------------------------------------------
-- Activity log
-- ---------------------------------------------------------------------------
create table public.activities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  issue_id uuid references public.issues (id) on delete cascade,
  actor_id uuid not null references public.profiles (id),
  action text not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index idx_activities_workspace on public.activities (workspace_id, created_at desc);
create index idx_activities_issue on public.activities (issue_id, created_at desc);

-- Log issue lifecycle changes automatically.
create or replace function public.log_issue_activity()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  ws uuid;
  changes jsonb := '{}';
begin
  select workspace_id into ws from public.projects where id = coalesce(new.project_id, old.project_id);

  if tg_op = 'INSERT' then
    insert into public.activities (workspace_id, project_id, issue_id, actor_id, action, details)
    values (ws, new.project_id, new.id, new.reporter_id, 'issue_created',
            jsonb_build_object('title', new.title, 'number', new.number));
    return new;
  end if;

  if new.status is distinct from old.status then
    changes := changes || jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status));
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    changes := changes || jsonb_build_object('assignee_id', jsonb_build_object('from', old.assignee_id, 'to', new.assignee_id));
  end if;
  if new.priority is distinct from old.priority then
    changes := changes || jsonb_build_object('priority', jsonb_build_object('from', old.priority, 'to', new.priority));
  end if;
  if new.title is distinct from old.title then
    changes := changes || jsonb_build_object('title', jsonb_build_object('from', old.title, 'to', new.title));
  end if;

  if changes <> '{}' then
    insert into public.activities (workspace_id, project_id, issue_id, actor_id, action, details)
    values (ws, new.project_id, new.id, coalesce(auth.uid(), new.reporter_id), 'issue_updated', changes);
  end if;
  return new;
end;
$$;

create trigger issues_log_activity
  after insert or update on public.issues
  for each row execute function public.log_issue_activity();

-- ---------------------------------------------------------------------------
-- updated_at bookkeeping
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger touch_profiles before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger touch_workspaces before update on public.workspaces
  for each row execute function public.touch_updated_at();
create trigger touch_projects before update on public.projects
  for each row execute function public.touch_updated_at();
create trigger touch_issues before update on public.issues
  for each row execute function public.touch_updated_at();
create trigger touch_comments before update on public.comments
  for each row execute function public.touch_updated_at();
