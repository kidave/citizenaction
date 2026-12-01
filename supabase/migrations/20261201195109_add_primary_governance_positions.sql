alter table public.position
  add column if not exists is_primary boolean not null default false,
  add column if not exists display_order integer not null default 0;

comment on column public.position.is_primary is
  'Whether this position is a principal office of its appointing organization. This is position-level metadata, not an appointment attribute.';

comment on column public.position.display_order is
  'Display order for principal positions within an organization.';

create index if not exists position_primary_organization_order_idx
  on public.position (appointing_organization_id, display_order, name)
  where is_primary = true;

notify pgrst, 'reload schema';
