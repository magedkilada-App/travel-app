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
