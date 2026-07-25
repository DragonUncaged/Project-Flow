-- Production-readiness hardening (round 2).

-- 1. Owner protection: admins may manage members, but must not touch the
--    owner's row nor grant the owner role.
drop policy "members_update_admin" on public.workspace_members;
create policy "members_update_admin" on public.workspace_members
  for update to authenticated
  using (public.can_edit_workspace(workspace_id) and role <> 'owner')
  with check (public.can_edit_workspace(workspace_id) and role <> 'owner');

drop policy "members_delete" on public.workspace_members;
create policy "members_delete" on public.workspace_members
  for delete to authenticated using (
    (public.can_edit_workspace(workspace_id) and role <> 'owner')
    or user_id = auth.uid()
  );

-- 2. Immutable columns: replace the blanket UPDATE grant with per-column
--    grants so identity/lineage fields can't be rewritten via the API
--    (e.g. moving an issue across workspaces or forging authorship).
revoke update on public.profiles          from authenticated;
revoke update on public.workspaces        from authenticated;
revoke update on public.workspace_members from authenticated;
revoke update on public.workspace_invites from authenticated;
revoke update on public.projects          from authenticated;
revoke update on public.issues            from authenticated;
revoke update on public.comments          from authenticated;
revoke update on public.issue_links       from authenticated;
revoke update on public.time_entries      from authenticated;

grant update (full_name, avatar_url)                     on public.profiles          to authenticated;
grant update (name, slug, logo_url)                      on public.workspaces        to authenticated;
grant update (role)                                      on public.workspace_members to authenticated;
grant update (role)                                      on public.workspace_invites to authenticated;
grant update (key, name, description, status, lead_id)   on public.projects          to authenticated;
grant update (title, description, status, priority, assignee_id,
              labels, due_date, story_points, parent_id, sort_order)
                                                         on public.issues            to authenticated;
grant update (body, edited)                              on public.comments          to authenticated;
grant update (link_type)                                 on public.issue_links       to authenticated;
grant update (minutes, note)                             on public.time_entries      to authenticated;

-- anon keeps nothing beyond what RLS already denies, but be explicit:
revoke update on public.profiles, public.workspaces, public.workspace_members,
  public.workspace_invites, public.projects, public.issues, public.comments,
  public.issue_links, public.time_entries from anon;

-- 3. Reserved slugs: enforce server-side, not just in the UI.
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

  if p_slug in ('login','register','auth','setup','onboarding','api','settings') then
    raise exception 'that workspace URL is reserved';
  end if;

  insert into workspaces (name, slug, created_by)
  values (p_name, p_slug, auth.uid())
  returning id into ws_id;

  insert into workspace_members (workspace_id, user_id, role)
  values (ws_id, auth.uid(), 'owner');

  return ws_id;
end;
$$;
