-- 002: let every signed-in officer see all facilities and photos (shared map + search).
-- Writing is unchanged: officers can only add/edit their own records; only admins delete.

drop policy if exists "facilities: read own or admin" on public.facilities;
drop policy if exists "facilities: read all signed-in" on public.facilities;
create policy "facilities: read all signed-in" on public.facilities
  for select to authenticated using (true);

drop policy if exists "photos: read own or admin" on storage.objects;
drop policy if exists "photos: read all signed-in" on storage.objects;
create policy "photos: read all signed-in" on storage.objects
  for select to authenticated
  using (bucket_id = 'facility-photos');
