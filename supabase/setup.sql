-- Trips app — one-time setup for a NEW, separate Supabase project.
-- Paste the whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run twice.

-- 1. Table: one row per trip / packing template / file record
create table if not exists public.travel_docs (
  id          text primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('trip', 'template', 'file')),
  data        jsonb not null default '{}'::jsonb,
  updated_at  bigint not null,               -- device clock (ms), used to pick the newer edit
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now()  -- server clock, used as the sync cursor
);
create index if not exists travel_docs_user_synced on public.travel_docs (user_id, synced_at);

create or replace function public.travel_docs_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.synced_at := now();
  new.user_id := auth.uid();   -- a row always belongs to whoever wrote it
  return new;
end $$;
drop trigger if exists travel_docs_touch on public.travel_docs;
create trigger travel_docs_touch before insert or update on public.travel_docs
  for each row execute function public.travel_docs_touch();

-- 2. Row-level security: each signed-in user sees only their own rows
alter table public.travel_docs enable row level security;
drop policy if exists "own rows select" on public.travel_docs;
drop policy if exists "own rows insert" on public.travel_docs;
drop policy if exists "own rows update" on public.travel_docs;
drop policy if exists "own rows delete" on public.travel_docs;
create policy "own rows select" on public.travel_docs for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows insert" on public.travel_docs for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own rows update" on public.travel_docs for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows delete" on public.travel_docs for delete to authenticated using (user_id = (select auth.uid()));

-- 3. Explicit grants (signed-in users + service role only; never anon)
revoke all on public.travel_docs from anon;
grant select, insert, update, delete on public.travel_docs to authenticated, service_role;

-- 4. Private storage bucket for tickets / PDFs / photos, one folder per user
insert into storage.buckets (id, name, public, file_size_limit)
values ('travel-files', 'travel-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "travel files select" on storage.objects;
drop policy if exists "travel files insert" on storage.objects;
drop policy if exists "travel files update" on storage.objects;
drop policy if exists "travel files delete" on storage.objects;
create policy "travel files select" on storage.objects for select to authenticated
  using (bucket_id = 'travel-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "travel files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'travel-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "travel files update" on storage.objects for update to authenticated
  using (bucket_id = 'travel-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "travel files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'travel-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
