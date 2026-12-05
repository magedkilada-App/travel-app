-- Trips catch-up: runs v4 (add-people), v5 (add-viewers), v6 + v7 (add-mydocs-share) in order.
-- Every step is safe to run again. Paste into Supabase → SQL Editor → Run.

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

-- My documents (v67): a passport, ID or insurance kept by one person FOR another traveller can be read
-- by that traveller on their own devices. Only the person who added it can change or delete it.
-- Run once in the Supabase SQL editor of the Trips project. Safe to run again.
-- Includes the v6 step (add-for-person.sql) in case it was never run.

alter table public.travel_docs add column if not exists for_user uuid references auth.users (id) on delete set null;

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
