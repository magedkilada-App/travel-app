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
