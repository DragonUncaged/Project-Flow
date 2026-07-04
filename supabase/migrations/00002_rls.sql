-- ProjectFlow row-level security
-- Multi-tenancy: every row is reachable only through workspace membership.

-- ---------------------------------------------------------------------------
-- Helper functions (security definer avoids recursive RLS lookups)
-- ---------------------------------------------------------------------------
create or replace function public.is_workspace_member(ws uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1 from workspace_members
    where workspace_id = ws and user_id = auth.uid()
  );
$$;

create or replace function public.workspace_role(ws uuid)
returns text
language sql
security definer set search_path = public
stable
as $$
  select role from workspace_members
  where workspace_id = ws and user_id = auth.uid();
$$;

create or replace function public.can_edit_workspace(ws uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select public.workspace_role(ws) in ('owner', 'admin');
$$;

-- Members who can write content (everyone except viewers).
create or replace function public.can_write_in_workspace(ws uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select public.workspace_role(ws) in ('owner', 'admin', 'member');
$$;

create or replace function public.issue_workspace(issue uuid)
returns uuid
language sql
security definer set search_path = public
stable
as $$
  select p.workspace_id from issues i join projects p on p.id = i.project_id
  where i.id = issue;
$$;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.projects enable row level security;
alter table public.issues enable row level security;
alter table public.comments enable row level security;
alter table public.issue_links enable row level security;
alter table public.time_entries enable row level security;
alter table public.activities enable row level security;

-- ---------------------------------------------------------------------------
-- Profiles: any signed-in user can read (needed for avatars/assignee pickers),
-- only the owner can update.
-- ---------------------------------------------------------------------------
create policy "profiles_select" on public.profiles
  for select to authenticated using (true);

create policy "profiles_update_own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- ---------------------------------------------------------------------------
-- Workspaces
-- ---------------------------------------------------------------------------
create policy "workspaces_select_member" on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));

create policy "workspaces_insert_own" on public.workspaces
  for insert to authenticated with check (created_by = auth.uid());

create policy "workspaces_update_admin" on public.workspaces
  for update to authenticated using (public.can_edit_workspace(id));

create policy "workspaces_delete_owner" on public.workspaces
  for delete to authenticated using (public.workspace_role(id) = 'owner');

-- ---------------------------------------------------------------------------
-- Workspace members
-- ---------------------------------------------------------------------------
create policy "members_select_same_workspace" on public.workspace_members
  for select to authenticated using (public.is_workspace_member(workspace_id));

-- Admins manage members; a user may also insert themself as owner of a
-- workspace they just created (the create_workspace RPC path).
create policy "members_insert" on public.workspace_members
  for insert to authenticated with check (
    public.can_edit_workspace(workspace_id)
    or (
      user_id = auth.uid() and role = 'owner'
      and exists (
        select 1 from public.workspaces w
        where w.id = workspace_id and w.created_by = auth.uid()
      )
    )
  );

create policy "members_update_admin" on public.workspace_members
  for update to authenticated using (public.can_edit_workspace(workspace_id));

create policy "members_delete" on public.workspace_members
  for delete to authenticated using (
    public.can_edit_workspace(workspace_id) or user_id = auth.uid()
  );

-- ---------------------------------------------------------------------------
-- Workspace invites: admins manage them; the invitee can see and delete
-- their own (deletion happens via the accept_workspace_invite RPC).
-- ---------------------------------------------------------------------------
create policy "invites_select" on public.workspace_invites
  for select to authenticated using (
    public.can_edit_workspace(workspace_id)
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

create policy "invites_insert_admin" on public.workspace_invites
  for insert to authenticated with check (public.can_edit_workspace(workspace_id));

create policy "invites_delete" on public.workspace_invites
  for delete to authenticated using (
    public.can_edit_workspace(workspace_id)
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

-- ---------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------
create policy "projects_select_member" on public.projects
  for select to authenticated using (public.is_workspace_member(workspace_id));

create policy "projects_insert_writer" on public.projects
  for insert to authenticated with check (public.can_write_in_workspace(workspace_id));

create policy "projects_update_admin" on public.projects
  for update to authenticated using (public.can_edit_workspace(workspace_id));

create policy "projects_delete_admin" on public.projects
  for delete to authenticated using (public.can_edit_workspace(workspace_id));

-- ---------------------------------------------------------------------------
-- Issues
-- ---------------------------------------------------------------------------
create policy "issues_select_member" on public.issues
  for select to authenticated using (
    public.is_workspace_member((select workspace_id from public.projects where id = project_id))
  );

create policy "issues_insert_writer" on public.issues
  for insert to authenticated with check (
    reporter_id = auth.uid()
    and public.can_write_in_workspace((select workspace_id from public.projects where id = project_id))
  );

create policy "issues_update_writer" on public.issues
  for update to authenticated using (
    public.can_write_in_workspace((select workspace_id from public.projects where id = project_id))
  );

create policy "issues_delete" on public.issues
  for delete to authenticated using (
    reporter_id = auth.uid()
    or public.can_edit_workspace((select workspace_id from public.projects where id = project_id))
  );

-- ---------------------------------------------------------------------------
-- Comments
-- ---------------------------------------------------------------------------
create policy "comments_select_member" on public.comments
  for select to authenticated using (public.is_workspace_member(public.issue_workspace(issue_id)));

create policy "comments_insert_writer" on public.comments
  for insert to authenticated with check (
    author_id = auth.uid()
    and public.can_write_in_workspace(public.issue_workspace(issue_id))
  );

create policy "comments_update_own" on public.comments
  for update to authenticated using (author_id = auth.uid());

create policy "comments_delete" on public.comments
  for delete to authenticated using (
    author_id = auth.uid()
    or public.can_edit_workspace(public.issue_workspace(issue_id))
  );

-- ---------------------------------------------------------------------------
-- Issue links
-- ---------------------------------------------------------------------------
create policy "issue_links_select" on public.issue_links
  for select to authenticated using (public.is_workspace_member(public.issue_workspace(source_issue_id)));

create policy "issue_links_insert" on public.issue_links
  for insert to authenticated with check (
    created_by = auth.uid()
    and public.can_write_in_workspace(public.issue_workspace(source_issue_id))
    and public.issue_workspace(source_issue_id) = public.issue_workspace(target_issue_id)
  );

create policy "issue_links_delete" on public.issue_links
  for delete to authenticated using (
    public.can_write_in_workspace(public.issue_workspace(source_issue_id))
  );

-- ---------------------------------------------------------------------------
-- Time entries
-- ---------------------------------------------------------------------------
create policy "time_entries_select" on public.time_entries
  for select to authenticated using (public.is_workspace_member(public.issue_workspace(issue_id)));

create policy "time_entries_insert_own" on public.time_entries
  for insert to authenticated with check (
    user_id = auth.uid()
    and public.can_write_in_workspace(public.issue_workspace(issue_id))
  );

create policy "time_entries_update_own" on public.time_entries
  for update to authenticated using (user_id = auth.uid());

create policy "time_entries_delete_own" on public.time_entries
  for delete to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Activities: readable by members; written by triggers (security definer)
-- ---------------------------------------------------------------------------
create policy "activities_select_member" on public.activities
  for select to authenticated using (public.is_workspace_member(workspace_id));

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

-- Create a workspace and its owner membership atomically.
create or replace function public.create_workspace(p_name text, p_slug text)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  ws_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  insert into workspaces (name, slug, created_by)
  values (p_name, p_slug, auth.uid())
  returning id into ws_id;

  insert into workspace_members (workspace_id, user_id, role)
  values (ws_id, auth.uid(), 'owner');

  return ws_id;
end;
$$;

-- Accept an invite addressed to the calling user's email.
create or replace function public.accept_workspace_invite(p_invite_id uuid)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  inv record;
begin
  select * into inv from workspace_invites where id = p_invite_id;

  if inv is null then
    raise exception 'invite not found';
  end if;

  if lower(inv.email) <> lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'invite is for a different email';
  end if;

  insert into workspace_members (workspace_id, user_id, role)
  values (inv.workspace_id, auth.uid(), inv.role)
  on conflict (workspace_id, user_id) do nothing;

  delete from workspace_invites where id = p_invite_id;

  return inv.workspace_id;
end;
$$;
