-- Store each qualification as its own person_education row.
-- The institution and its AISHE identity remain canonical in public.education.
alter table public.person_education
  add column if not exists qualification_level text,
  add column if not exists course text;

comment on column public.person_education.qualification_level is
  'Application-managed qualification level; intentionally text rather than a PostgreSQL enum.';
comment on column public.person_education.course is
  'Free-text course or subject associated with this qualification.';
