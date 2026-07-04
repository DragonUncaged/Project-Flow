-- Realtime configuration: broadcast issue and comment changes.

-- Full replica identity so DELETE payloads include project_id / issue_id,
-- which client-side postgres_changes filters rely on.
alter table public.issues replica identity full;
alter table public.comments replica identity full;

alter publication supabase_realtime add table public.issues;
alter publication supabase_realtime add table public.comments;
