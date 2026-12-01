drop index if exists public.position_primary_organization_order_idx;
alter table public.position drop column if exists display_order;

alter table public.person add column if not exists hometown_geography_id uuid;
alter table public.person drop constraint if exists person_hometown_geography_id_fkey;
alter table public.person add constraint person_hometown_geography_id_fkey
  foreign key (hometown_geography_id)
  references public.geographies(id)
  on delete set null;

comment on column public.person.hometown_geography_id is
  'District geography representing the person hometown.';

notify pgrst, 'reload schema';
