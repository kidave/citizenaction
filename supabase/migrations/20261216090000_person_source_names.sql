-- Preserve exact public-source spellings separately from the canonical person name.
-- person.name remains the public-facing, normalized display name.
create table if not exists public.person_name (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.person(id) on delete cascade,
  source text not null,
  source_id text not null,
  source_name text not null,
  normalized_name text not null,
  normalized_key text not null,
  name_type text not null default 'official'
    check (name_type in ('official', 'alias', 'historical')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint person_name_source_identity_check
    check (nullif(btrim(source), '') is not null and nullif(btrim(source_id), '') is not null),
  constraint person_name_source_name_check
    check (nullif(btrim(source_name), '') is not null and nullif(btrim(normalized_name), '') is not null)
);

create unique index if not exists person_name_source_variant_unique
  on public.person_name (source, source_id, normalized_key);

create index if not exists person_name_person_idx
  on public.person_name (person_id);

create index if not exists person_name_normalized_key_idx
  on public.person_name (normalized_key);

alter table public.person_name enable row level security;

-- Source-name records are written by trusted import jobs using the service role.
-- No public or authenticated read/write policy is added until a UI needs these records.

comment on table public.person_name is
  'Original and normalized names published by external sources, linked to one canonical person.';
comment on column public.person_name.source_name is
  'Exact name string as published by the external source; never overwritten by normalization.';
comment on column public.person_name.normalized_name is
  'Clean display form with non-identity honorifics removed; person.name uses this form when appropriate.';
comment on column public.person_name.normalized_key is
  'Conservative matching key derived from normalized_name; not a display value.';
