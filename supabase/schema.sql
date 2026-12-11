-- Facility Data Collection — Supabase schema
-- Run once in Supabase Dashboard → SQL Editor. Safe to re-run.

-- =========================================================
-- Profiles: one row per user, with a role (officer | admin)
-- =========================================================
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  role        text not null default 'officer' check (role in ('officer', 'admin')),
  created_at  timestamptz not null default now()
);

-- Create a profile automatically when a user is created/invited.
-- full_name comes from user metadata: {"full_name": "..."}
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', new.email))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- =========================================================
-- Facilities
-- =========================================================
create table if not exists public.facilities (
  id                uuid primary key,                 -- generated on the phone
  officer_id        uuid not null default auth.uid() references auth.users (id),
  officer_name      text,
  facility_type     text not null check (facility_type in
                      ('LPG Add-On', 'LPG Plant', 'Filling Station', 'PMS/AGO Storage', 'Industrial Facility')),
  station_name      text not null,
  lga               text,
  address           text,
  lat               double precision not null check (lat between -90 and 90),
  lng               double precision not null check (lng between -180 and 180),
  gps_accuracy_m    double precision,
  gps_captured_at   timestamptz,
  license_status    text not null,
  license_no        text,
  license_expiry    date,
  remarks           text,
  photo1_path       text,                              -- path in storage bucket facility-photos
  photo2_path       text,
  captured_at       timestamptz not null,              -- when the officer first saved it
  device_updated_at timestamptz not null,              -- last edit on the phone
  uploaded_at       timestamptz not null default now(),
  server_updated_at timestamptz not null default now()
);

create index if not exists facilities_officer_idx on public.facilities (officer_id);
create index if not exists facilities_type_idx    on public.facilities (facility_type);
create index if not exists facilities_lga_idx     on public.facilities (lga);

-- On insert: officer_name always comes from the uploader's profile, never from the phone.
create or replace function public.facilities_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.officer_name := (select full_name from public.profiles where id = new.officer_id);
  new.uploaded_at := now();
  new.server_updated_at := now();
  return new;
end $$;

drop trigger if exists facilities_insert on public.facilities;
create trigger facilities_insert
  before insert on public.facilities
  for each row execute function public.facilities_before_insert();

-- On update: keep ownership, officer name and first upload time fixed.
create or replace function public.touch_server_updated_at()
returns trigger language plpgsql as $$
begin
  new.server_updated_at := now();
  new.uploaded_at := old.uploaded_at;
  new.officer_id := old.officer_id;
  new.officer_name := old.officer_name;
  return new;
end $$;

drop trigger if exists facilities_touch on public.facilities;
create trigger facilities_touch
  before update on public.facilities
  for each row execute function public.touch_server_updated_at();

-- =========================================================
-- Row Level Security
-- All signed-in staff: read every facility (shared map + search).
-- Officers: insert/update their own rows. No delete (audit trail).
-- Admins: update and delete anything.
-- =========================================================
alter table public.profiles   enable row level security;
alter table public.facilities enable row level security;

drop policy if exists "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or admin" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles: admin manages" on public.profiles;
create policy "profiles: admin manages" on public.profiles
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "facilities: read own or admin" on public.facilities;
drop policy if exists "facilities: read all signed-in" on public.facilities;
create policy "facilities: read all signed-in" on public.facilities
  for select to authenticated using (true);

drop policy if exists "facilities: insert own" on public.facilities;
create policy "facilities: insert own" on public.facilities
  for insert to authenticated with check (officer_id = auth.uid());

drop policy if exists "facilities: update own or admin" on public.facilities;
create policy "facilities: update own or admin" on public.facilities
  for update to authenticated
  using (officer_id = auth.uid() or public.is_admin())
  with check (officer_id = auth.uid() or public.is_admin());

drop policy if exists "facilities: admin delete" on public.facilities;
create policy "facilities: admin delete" on public.facilities
  for delete to authenticated using (public.is_admin());

-- =========================================================
-- Table privileges for signed-in users (RLS above still limits which rows).
-- Anonymous (not signed in) users get nothing.
-- =========================================================
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.facilities to authenticated;
grant select, update on public.profiles to authenticated;
grant execute on function public.is_admin() to authenticated;
revoke all on public.facilities from anon;
revoke all on public.profiles from anon;

-- =========================================================
-- Storage: private bucket, files stored as <officer_id>/<record_id>/photo1.jpg
-- =========================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('facility-photos', 'facility-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "photos: officer writes own folder" on storage.objects;
create policy "photos: officer writes own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'facility-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "photos: officer overwrites own folder" on storage.objects;
create policy "photos: officer overwrites own folder" on storage.objects
  for update to authenticated
  using (bucket_id = 'facility-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "photos: read own or admin" on storage.objects;
drop policy if exists "photos: read all signed-in" on storage.objects;
create policy "photos: read all signed-in" on storage.objects
  for select to authenticated
  using (bucket_id = 'facility-photos');

drop policy if exists "photos: admin delete" on storage.objects;
create policy "photos: admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'facility-photos' and public.is_admin());

-- =========================================================
-- Profile pictures (see migrations/003_avatars.sql)
-- =========================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "avatars: upload own" on storage.objects;
create policy "avatars: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars: replace own" on storage.objects;
create policy "avatars: replace own" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars: read signed-in" on storage.objects;
create policy "avatars: read signed-in" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars');
