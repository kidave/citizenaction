alter table public.position
  add column if not exists is_primary boolean not null default false;

comment on column public.position.is_primary is
  'Whether this position is a principal office of its appointing organization. This is position-level metadata, not an appointment attribute.';

notify pgrst, 'reload schema';
