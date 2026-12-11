-- 004: add "Industrial Facility" to the allowed facility types.
alter table public.facilities drop constraint if exists facilities_facility_type_check;
alter table public.facilities add constraint facilities_facility_type_check
  check (facility_type in ('LPG Add-On', 'LPG Plant', 'Filling Station', 'PMS/AGO Storage', 'Industrial Facility'));
