
-- Trips app — one-time setup for a NEW, separate Supabase project.
-- Paste the whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run again (it updates what is already there).
--
-- Model: a trip is shared through travel_members. The person who creates a
-- trip is its owner; people who join through an invite link are editors.
-- Owner and editors can see and edit the trip, its files and expenses.
-- Only the owner can invite, remove people or delete the trip.

-- ---------------------------------------------------------------- tables
create table if not exists public.travel_docs (
  id          text primary key,
  user_id     uuid default auth.uid() references auth.users (id) on delete set null, -- creator
  trip_id     text,                                  -- null only for personal packing templates
  kind        text not null check (kind in ('trip', 'template', 'file', 'item')),
  visibility  text not null default 'trip' check (visibility in ('trip', 'private')), -- private = only its creator
  data        jsonb not null default '{}'::jsonb,
  updated_at  bigint not null,                       -- device clock (ms): newer edit wins per item
  deleted     boolean not null default false,
  synced_at   timestamptz not null default now()     -- server clock: the sync cursor
);
create index if not exists travel_docs_trip on public.travel_docs (trip_id);
create index if not exists travel_docs_synced on public.travel_docs (synced_at);
-- upgrades an older install of this script
alter table public.travel_docs add column if not exists visibility text not null default 'trip';
alter table public.travel_docs drop constraint if exists travel_docs_kind_check;
alter table public.travel_docs add constraint travel_docs_kind_check check (kind in ('trip', 'template', 'file', 'item'));
alter table public.travel_docs drop constraint if exists travel_docs_visibility_check;
alter table public.travel_docs add constraint travel_docs_visibility_check check (visibility in ('trip', 'private'));

create table if not exists public.travel_members (
  trip_id   text not null,
  user_id   uuid not null references auth.users (id) on delete cascade,
  role      text not null default 'editor' check (role in ('owner', 'editor')),
  name      text,
  email     text,
  added_at  timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index if not exists travel_members_user on public.travel_members (user_id);

create table if not exists public.travel_invites (
  token       text primary key default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  trip_id     text not null,
  created_by  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '30 days',
  revoked     boolean not null default false
);
create index if not exists travel_invites_trip on public.travel_invites (trip_id);

-- ---------------------------------------------------------------- helpers
-- security definer so policies can check membership without recursion
create or replace function public.travel_is_member(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.travel_members m where m.trip_id = t and m.user_id = auth.uid())
$$;
create or replace function public.travel_is_owner(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.travel_members m where m.trip_id = t and m.user_id = auth.uid() and m.role = 'owner')
$$;
-- Can I see this row (and its file)? Trip rows: members. Private rows: only their creator.
create or replace function public.travel_can_see_doc(doc_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.travel_docs d
    where d.id = doc_id
      and ((d.trip_id is null and d.user_id = auth.uid())
           or (public.travel_is_member(d.trip_id) and (d.visibility = 'trip' or d.user_id = auth.uid()))))
$$;
create or replace function public.travel_trip_claimed(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.travel_members m where m.trip_id = t)
$$;

-- ---------------------------------------------------------------- triggers
create or replace function public.travel_docs_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.synced_at := now();
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    if new.kind = 'trip' then new.trip_id := new.id; end if;
  else
    new.user_id := old.user_id;   -- creator, trip and kind never change
    new.trip_id := old.trip_id;
    new.kind    := old.kind;
    if new.visibility is distinct from old.visibility and old.user_id is distinct from auth.uid() then
      raise exception 'Only the person who added this can change who sees it' using errcode = '42501';
    end if;
    if old.kind = 'trip' and new.deleted and not old.deleted and not public.travel_is_owner(old.id) then
      raise exception 'Only the trip owner can delete a trip' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists travel_docs_before on public.travel_docs;
create trigger travel_docs_before before insert or update on public.travel_docs
  for each row execute function public.travel_docs_before();

create or replace function public.travel_docs_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'trip' and auth.uid() is not null then
    insert into public.travel_members (trip_id, user_id, role, name, email)
    values (new.id, auth.uid(), 'owner', auth.jwt() -> 'user_metadata' ->> 'name', auth.jwt() ->> 'email')
    on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists travel_docs_after_insert on public.travel_docs;
create trigger travel_docs_after_insert after insert on public.travel_docs
  for each row execute function public.travel_docs_after_insert();

-- ---------------------------------------------------------------- joining with an invite link
create or replace function public.travel_accept_invite(p_token text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_trip text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select trip_id into v_trip from public.travel_invites
   where token = p_token and not revoked and expires_at > now();
  if v_trip is null then
    raise exception 'This invite link has expired or was cancelled. Ask for a new one.';
  end if;
  insert into public.travel_members (trip_id, user_id, role, name, email)
  values (v_trip, auth.uid(), 'editor', nullif(trim(p_name), ''), auth.jwt() ->> 'email')
  on conflict (trip_id, user_id) do update set name = coalesce(excluded.name, public.travel_members.name);
  return v_trip;
end $$;

revoke execute on function public.travel_is_member(text), public.travel_is_owner(text), public.travel_trip_claimed(text),
  public.travel_can_see_doc(text), public.travel_accept_invite(text, text) from public, anon;
grant execute on function public.travel_is_member(text), public.travel_is_owner(text), public.travel_trip_claimed(text),
  public.travel_can_see_doc(text), public.travel_accept_invite(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------- row-level security
alter table public.travel_docs enable row level security;
alter table public.travel_members enable row level security;
alter table public.travel_invites enable row level security;

drop policy if exists "docs read" on public.travel_docs;
drop policy if exists "docs insert" on public.travel_docs;
drop policy if exists "docs update" on public.travel_docs;
create policy "docs read" on public.travel_docs for select to authenticated using (
  (trip_id is null and user_id = (select auth.uid()))
  or (public.travel_is_member(trip_id) and (visibility = 'trip' or user_id = (select auth.uid()))));
create policy "docs insert" on public.travel_docs for insert to authenticated with check (
  (kind = 'template' and trip_id is null and user_id = (select auth.uid()))
  or public.travel_is_member(trip_id)
  or (kind = 'trip' and trip_id = id and not public.travel_trip_claimed(id)));
create policy "docs update" on public.travel_docs for update to authenticated
  using ((trip_id is null and user_id = (select auth.uid()))
         or (public.travel_is_member(trip_id) and (visibility = 'trip' or user_id = (select auth.uid()))))
  with check ((trip_id is null and user_id = (select auth.uid())) or public.travel_is_member(trip_id));
-- no delete policy: deletions are soft (deleted = true) so every device hears about them

drop policy if exists "members read" on public.travel_members;
drop policy if exists "members remove" on public.travel_members;
drop policy if exists "members rename self" on public.travel_members;
create policy "members read" on public.travel_members for select to authenticated using (public.travel_is_member(trip_id));
create policy "members remove" on public.travel_members for delete to authenticated using (
  role <> 'owner' and (user_id = (select auth.uid()) or public.travel_is_owner(trip_id)));
create policy "members rename self" on public.travel_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "invites read" on public.travel_invites;
drop policy if exists "invites create" on public.travel_invites;
drop policy if exists "invites cancel" on public.travel_invites;
create policy "invites read" on public.travel_invites for select to authenticated using (public.travel_is_owner(trip_id));
create policy "invites create" on public.travel_invites for insert to authenticated
  with check (public.travel_is_owner(trip_id) and created_by = (select auth.uid()));
create policy "invites cancel" on public.travel_invites for update to authenticated
  using (public.travel_is_owner(trip_id)) with check (public.travel_is_owner(trip_id));

-- ---------------------------------------------------------------- explicit grants (never anon)
revoke all on public.travel_docs, public.travel_members, public.travel_invites from anon;
revoke all on public.travel_docs, public.travel_members, public.travel_invites from authenticated;
grant select, insert, update on public.travel_docs to authenticated;
grant select, delete on public.travel_members to authenticated;
grant update (name) on public.travel_members to authenticated;
grant select, insert on public.travel_invites to authenticated;
grant update (revoked) on public.travel_invites to authenticated;
grant all on public.travel_docs, public.travel_members, public.travel_invites to service_role;

-- ---------------------------------------------------------------- files: private bucket, folder per trip
insert into storage.buckets (id, name, public, file_size_limit)
values ('travel-files', 'travel-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

-- Object name is <trip id>/<file id>. Access follows the file's row in travel_docs,
-- so a private passport scan can be fetched only by the person who added it.
-- The bucket is private: no public links; the app downloads with the signed-in session.
drop policy if exists "travel files select" on storage.objects;
drop policy if exists "travel files insert" on storage.objects;
drop policy if exists "travel files update" on storage.objects;
drop policy if exists "travel files delete" on storage.objects;
create policy "travel files select" on storage.objects for select to authenticated
  using (bucket_id = 'travel-files' and public.travel_can_see_doc(storage.filename(name)));
create policy "travel files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'travel-files' and public.travel_can_see_doc(storage.filename(name))
              and public.travel_is_member((storage.foldername(name))[1]));
create policy "travel files update" on storage.objects for update to authenticated
  using (bucket_id = 'travel-files' and public.travel_can_see_doc(storage.filename(name)));
create policy "travel files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'travel-files' and public.travel_can_see_doc(storage.filename(name)));

-- ---------------------------------------------------------------- live updates
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'travel_docs') then
    alter publication supabase_realtime add table public.travel_docs;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'travel_members') then
    alter publication supabase_realtime add table public.travel_members;
  end if;
end $$;

-- ================================================================ v4 additions (also in add-people.sql)
-- Trips v4 · "My people": add someone you already travel with to a trip, without an invite link.
-- Additive and safe to run more than once. Paste into Supabase → SQL Editor → Run.

-- Who has ever shared a trip with whom (kept when someone later leaves a trip)
create table if not exists public.travel_known_people (
  owner_id   uuid not null references auth.users (id) on delete cascade,
  person_id  uuid not null references auth.users (id) on delete cascade,
  name       text,
  seen_at    timestamptz not null default now(),
  primary key (owner_id, person_id),
  check (owner_id <> person_id)
);
alter table public.travel_known_people enable row level security;

drop policy if exists "known people read own" on public.travel_known_people;
create policy "known people read own" on public.travel_known_people for select to authenticated
  using (owner_id = auth.uid());
-- no insert / update / delete policies: rows are written only by the trigger below

revoke all on public.travel_known_people from anon;
revoke all on public.travel_known_people from authenticated;
grant select on public.travel_known_people to authenticated;
grant all on public.travel_known_people to service_role;

-- Whenever someone joins a trip, everyone on it "knows" each other
create or replace function public.travel_members_known() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.travel_known_people (owner_id, person_id, name)
    select m.user_id, new.user_id, new.name from public.travel_members m
     where m.trip_id = new.trip_id and m.user_id <> new.user_id
  on conflict (owner_id, person_id) do update set name = coalesce(excluded.name, public.travel_known_people.name), seen_at = now();
  insert into public.travel_known_people (owner_id, person_id, name)
    select new.user_id, m.user_id, m.name from public.travel_members m
     where m.trip_id = new.trip_id and m.user_id <> new.user_id
  on conflict (owner_id, person_id) do update set name = coalesce(excluded.name, public.travel_known_people.name), seen_at = now();
  return new;
end $$;
drop trigger if exists travel_members_known on public.travel_members;
create trigger travel_members_known after insert on public.travel_members
  for each row execute function public.travel_members_known();

-- Backfill from the trips you already share
insert into public.travel_known_people (owner_id, person_id, name)
  select a.user_id, b.user_id, b.name from public.travel_members a
    join public.travel_members b on b.trip_id = a.trip_id and b.user_id <> a.user_id
on conflict (owner_id, person_id) do nothing;

-- The owner of a trip adds someone they share, or shared, a trip with
create or replace function public.travel_add_member(p_trip text, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text; v_email text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not public.travel_is_owner(p_trip) then raise exception 'Only the trip owner can add people'; end if;
  if not exists (select 1 from public.travel_known_people where owner_id = auth.uid() and person_id = p_user) then
    raise exception 'You can only add people who share a trip with you. Send them an invite link instead.';
  end if;
  select name, email into v_name, v_email from public.travel_members
   where user_id = p_user order by added_at desc limit 1;
  if v_name is null then select name into v_name from public.travel_known_people where owner_id = auth.uid() and person_id = p_user; end if;
  insert into public.travel_members (trip_id, user_id, role, name, email)
  values (p_trip, p_user, 'editor', v_name, v_email)
  on conflict (trip_id, user_id) do nothing;
end $$;

revoke execute on function public.travel_add_member(text, uuid), public.travel_members_known() from public, anon;
grant execute on function public.travel_add_member(text, uuid) to authenticated, service_role;

-- ================================================================ v5 additions (also in add-viewers.sql)
-- Trips v5 · View-only people: the owner chooses per person "Can edit" or "Can view".
-- Run AFTER setup.sql (and add-people.sql). Additive and safe to run more than once.
-- Paste into Supabase → SQL Editor → Run.
--
-- A viewer sees the trip live but cannot add, change or delete anything on it.
-- They may still keep their OWN private items on the trip (e.g. their passport number),
-- which nobody else sees anyway.

-- roles: owner | editor | viewer
alter table public.travel_members drop constraint if exists travel_members_role_check;
alter table public.travel_members add constraint travel_members_role_check check (role in ('owner', 'editor', 'viewer'));

-- an invite link carries the role it gives
alter table public.travel_invites add column if not exists role text not null default 'editor';
alter table public.travel_invites drop constraint if exists travel_invites_role_check;
alter table public.travel_invites add constraint travel_invites_role_check check (role in ('editor', 'viewer'));

-- Can I change this trip? (owner or editor)
create or replace function public.travel_can_edit(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.travel_members m where m.trip_id = t and m.user_id = auth.uid() and m.role in ('owner', 'editor'))
$$;

-- joining: take the role from the link; someone already on the trip keeps their role
create or replace function public.travel_accept_invite(p_token text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_trip text; v_role text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select trip_id, role into v_trip, v_role from public.travel_invites
   where token = p_token and not revoked and expires_at > now();
  if v_trip is null then
    raise exception 'This invite link has expired or was cancelled. Ask for a new one.';
  end if;
  insert into public.travel_members (trip_id, user_id, role, name, email)
  values (v_trip, auth.uid(), coalesce(v_role, 'editor'), nullif(trim(p_name), ''), auth.jwt() ->> 'email')
  on conflict (trip_id, user_id) do update set name = coalesce(excluded.name, public.travel_members.name);
  return v_trip;
end $$;

-- the owner switches someone between "Can edit" and "Can view"
create or replace function public.travel_set_role(p_trip text, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not public.travel_is_owner(p_trip) then raise exception 'Only the trip owner can change what people may do'; end if;
  if p_role not in ('editor', 'viewer') then raise exception 'Unknown role'; end if;
  update public.travel_members set role = p_role where trip_id = p_trip and user_id = p_user and role <> 'owner';
end $$;

-- "My people": the owner adds someone directly, now with a role (editor by default)
drop function if exists public.travel_add_member(text, uuid);
create or replace function public.travel_add_member(p_trip text, p_user uuid, p_role text default 'editor') returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text; v_email text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not public.travel_is_owner(p_trip) then raise exception 'Only the trip owner can add people'; end if;
  if p_role not in ('editor', 'viewer') then raise exception 'Unknown role'; end if;
  if not exists (select 1 from public.travel_known_people where owner_id = auth.uid() and person_id = p_user) then
    raise exception 'You can only add people who share a trip with you. Send them an invite link instead.';
  end if;
  select name, email into v_name, v_email from public.travel_members
   where user_id = p_user order by added_at desc limit 1;
  if v_name is null then select name into v_name from public.travel_known_people where owner_id = auth.uid() and person_id = p_user; end if;
  insert into public.travel_members (trip_id, user_id, role, name, email)
  values (p_trip, p_user, p_role, v_name, v_email)
  on conflict (trip_id, user_id) do nothing;
end $$;

revoke execute on function public.travel_can_edit(text), public.travel_accept_invite(text, text),
  public.travel_set_role(text, uuid, text), public.travel_add_member(text, uuid, text) from public, anon;
grant execute on function public.travel_can_edit(text), public.travel_accept_invite(text, text),
  public.travel_set_role(text, uuid, text), public.travel_add_member(text, uuid, text) to authenticated, service_role;

-- trip rows: everyone on the trip reads (unchanged); only owner/editors write shared rows;
-- anyone on the trip may write their OWN private rows
drop policy if exists "docs insert" on public.travel_docs;
drop policy if exists "docs update" on public.travel_docs;
create policy "docs insert" on public.travel_docs for insert to authenticated with check (
  (kind = 'template' and trip_id is null and user_id = (select auth.uid()))
  or public.travel_can_edit(trip_id)
  or (public.travel_is_member(trip_id) and visibility = 'private' and kind in ('item', 'file'))
  or (kind = 'trip' and trip_id = id and not public.travel_trip_claimed(id)));
create policy "docs update" on public.travel_docs for update to authenticated
  using ((trip_id is null and user_id = (select auth.uid()))
         or (public.travel_can_edit(trip_id) and (visibility = 'trip' or user_id = (select auth.uid())))
         or (public.travel_is_member(trip_id) and visibility = 'private' and user_id = (select auth.uid())))
  with check ((trip_id is null and user_id = (select auth.uid()))
              or public.travel_can_edit(trip_id)
              or (visibility = 'private' and user_id = (select auth.uid())));

-- files follow their row: a viewer may only upload/replace/delete files of their own private items
drop policy if exists "travel files insert" on storage.objects;
drop policy if exists "travel files update" on storage.objects;
drop policy if exists "travel files delete" on storage.objects;
create policy "travel files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'travel-files' and public.travel_can_see_doc(storage.filename(name))
              and public.travel_is_member((storage.foldername(name))[1])
              and (public.travel_can_edit((storage.foldername(name))[1])
                   or exists (select 1 from public.travel_docs d where d.id = storage.filename(name) and d.visibility = 'private' and d.user_id = (select auth.uid()))));
create policy "travel files update" on storage.objects for update to authenticated
  using (bucket_id = 'travel-files' and public.travel_can_see_doc(storage.filename(name))
         and (public.travel_can_edit((storage.foldername(name))[1])
              or exists (select 1 from public.travel_docs d where d.id = storage.filename(name) and d.visibility = 'private' and d.user_id = (select auth.uid()))));
create policy "travel files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'travel-files' and public.travel_can_see_doc(storage.filename(name))
         and (public.travel_can_edit((storage.foldername(name))[1])
              or exists (select 1 from public.travel_docs d where d.id = storage.filename(name) and d.visibility = 'private' and d.user_id = (select auth.uid()))));

-- ---------------------------------------------------------------- v6: private documents for another member

alter table public.travel_docs add column if not exists for_user uuid references auth.users (id) on delete set null;

-- Can I see this row (and its file)? Trip rows: members. Private rows: their creator, and the member they are for.
create or replace function public.travel_can_see_doc(doc_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.travel_docs d
    where d.id = doc_id
      and ((d.trip_id is null and d.user_id = auth.uid())
           or (public.travel_is_member(d.trip_id) and (d.visibility = 'trip' or d.user_id = auth.uid() or d.for_user = auth.uid()))))
$$;

-- creator, trip and kind never change; who sees it (visibility, for_user) only by its creator
create or replace function public.travel_docs_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.synced_at := now();
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    if new.kind = 'trip' then new.trip_id := new.id; end if;
    if new.kind not in ('item', 'file') or new.visibility <> 'private' then new.for_user := null; end if;
  else
    new.user_id := old.user_id;
    new.trip_id := old.trip_id;
    new.kind    := old.kind;
    if new.visibility is distinct from old.visibility and old.user_id is distinct from auth.uid() then
      raise exception 'Only the person who added this can change who sees it' using errcode = '42501';
    end if;
    if old.user_id is distinct from auth.uid() then new.for_user := old.for_user; end if;
    if new.visibility <> 'private' then new.for_user := null; end if;
    if old.kind = 'trip' and new.deleted and not old.deleted and not public.travel_is_owner(old.id) then
      raise exception 'Only the trip owner can delete a trip' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop policy if exists "docs read" on public.travel_docs;
create policy "docs read" on public.travel_docs for select to authenticated using (
  (trip_id is null and user_id = (select auth.uid()))
  or (public.travel_is_member(trip_id) and (visibility = 'trip' or user_id = (select auth.uid()) or for_user = (select auth.uid()))));
-- writing is unchanged: a private row is written only by its creator (the person it is for can only read it)

-- Files: seeing is enough to download; replacing or deleting a private file stays with its creator
drop policy if exists "travel files insert" on storage.objects;
drop policy if exists "travel files update" on storage.objects;
drop policy if exists "travel files delete" on storage.objects;
create policy "travel files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'travel-files' and public.travel_is_member((storage.foldername(name))[1])
              and exists (select 1 from public.travel_docs d where d.id = storage.filename(name) and d.trip_id = (storage.foldername(name))[1]
                          and ((d.visibility = 'trip' and public.travel_can_edit(d.trip_id)) or d.user_id = (select auth.uid()))));
create policy "travel files update" on storage.objects for update to authenticated
  using (bucket_id = 'travel-files'
         and exists (select 1 from public.travel_docs d where d.id = storage.filename(name) and d.trip_id = (storage.foldername(name))[1]
                     and ((d.visibility = 'trip' and public.travel_can_edit(d.trip_id)) or d.user_id = (select auth.uid()))));
create policy "travel files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'travel-files'
         and exists (select 1 from public.travel_docs d where d.id = storage.filename(name) and d.trip_id = (storage.foldername(name))[1]
                     and ((d.visibility = 'trip' and public.travel_can_edit(d.trip_id)) or d.user_id = (select auth.uid()))));

-- ---------------------------------------------------------------- v7: My documents shared with the person they are for

-- Can I see this row (and its file)? Personal rows: their creator, and the person a "My documents" row is for.
create or replace function public.travel_can_see_doc(doc_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.travel_docs d
    where d.id = doc_id
      and ((d.trip_id is null and (d.user_id = auth.uid() or d.for_user = auth.uid()))
           or (public.travel_is_member(d.trip_id) and (d.visibility = 'trip' or d.user_id = auth.uid() or d.for_user = auth.uid()))))
$$;

-- creator, trip and kind never change; who sees it (visibility, for_user) only by its creator.
-- for_user is kept on private files and items, and now also on private "My documents" rows.
create or replace function public.travel_docs_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.synced_at := now();
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    if new.kind = 'trip' then new.trip_id := new.id; end if;
    if new.visibility <> 'private'
       or not (new.kind in ('item', 'file') or (new.kind = 'template' and new.data->>'type' = 'mydoc')) then
      new.for_user := null;
    end if;
  else
    new.user_id := old.user_id;
    new.trip_id := old.trip_id;
    new.kind    := old.kind;
    if new.visibility is distinct from old.visibility and old.user_id is distinct from auth.uid() then
      raise exception 'Only the person who added this can change who sees it' using errcode = '42501';
    end if;
    if old.user_id is distinct from auth.uid() then new.for_user := old.for_user; end if;
    if new.visibility <> 'private'
       or not (new.kind in ('item', 'file') or (new.kind = 'template' and new.data->>'type' = 'mydoc')) then
      new.for_user := null;
    end if;
    if old.kind = 'trip' and new.deleted and not old.deleted and not public.travel_is_owner(old.id) then
      raise exception 'Only the trip owner can delete a trip' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop policy if exists "docs read" on public.travel_docs;
create policy "docs read" on public.travel_docs for select to authenticated using (
  (trip_id is null and (user_id = (select auth.uid()) or for_user = (select auth.uid())))
  or (public.travel_is_member(trip_id) and (visibility = 'trip' or user_id = (select auth.uid()) or for_user = (select auth.uid()))));
-- writing is unchanged: a personal row is inserted and updated only by its creator ("docs insert" / "docs update")
