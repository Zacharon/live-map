-- Optional dedicated Supabase project. Run once after reviewing its Auth providers.
begin;
create table public.live_map_profiles (
  owner uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  payload text not null check (octet_length(payload) between 40 and 65536)
);
alter table public.live_map_profiles enable row level security;
revoke all on public.live_map_profiles from anon, public, authenticated;
grant select, insert, update (revision, payload) on public.live_map_profiles to authenticated;
create policy read_own on public.live_map_profiles for select to authenticated
using ((select auth.uid()) = owner);
create policy insert_own on public.live_map_profiles for insert to authenticated
with check ((select auth.uid()) = owner);
create policy update_own on public.live_map_profiles for update to authenticated
using ((select auth.uid()) = owner) with check ((select auth.uid()) = owner);
commit;
