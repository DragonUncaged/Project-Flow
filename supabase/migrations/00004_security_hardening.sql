-- Security hardening, per Supabase advisor findings.

-- Pin search_path on the remaining trigger functions.
alter function public.track_issue_completion() set search_path = public;
alter function public.touch_updated_at() set search_path = public;

-- Keep extensions out of the public schema.
create schema if not exists extensions;
alter extension pg_trgm set schema extensions;

-- Trigger-only functions must not be callable through the RPC API at all.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.set_issue_number() from public, anon, authenticated;
revoke execute on function public.log_issue_activity() from public, anon, authenticated;
revoke execute on function public.track_issue_completion() from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;

-- RLS helpers and RPCs: signed-in users only (policies evaluate them as the
-- querying role, so authenticated keeps EXECUTE).
revoke execute on function public.is_workspace_member(uuid) from public, anon;
revoke execute on function public.workspace_role(uuid) from public, anon;
revoke execute on function public.can_edit_workspace(uuid) from public, anon;
revoke execute on function public.can_write_in_workspace(uuid) from public, anon;
revoke execute on function public.issue_workspace(uuid) from public, anon;
revoke execute on function public.create_workspace(text, text) from public, anon;
revoke execute on function public.accept_workspace_invite(uuid) from public, anon;

grant execute on function
  public.is_workspace_member(uuid),
  public.workspace_role(uuid),
  public.can_edit_workspace(uuid),
  public.can_write_in_workspace(uuid),
  public.issue_workspace(uuid),
  public.create_workspace(text, text),
  public.accept_workspace_invite(uuid)
to authenticated;
