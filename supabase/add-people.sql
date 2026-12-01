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
