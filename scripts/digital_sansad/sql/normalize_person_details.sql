-- Idempotent person-detail normalisation from the complete raw Digital Sansad payload.
-- Run in Supabase SQL Editor after raw payloads have been imported.
-- Source payloads are never modified. Existing canonical values are retained
-- whenever the source does not provide a recognised value.

with source_rows as (
  select p.id, p.metadata->'source_payloads'->'lok_sabha_member' as raw
  from public.person p
  where p.metadata->'source_payloads' ? 'lok_sabha_member'
),
normalised as (
  select
    s.id,
    case lower(regexp_replace(coalesce(s.raw->>'categoryCode',''), '[^a-zA-Z]', '', 'g'))
      when 'sc' then 'sc'::public.social_category_enum
      when 'st' then 'st'::public.social_category_enum
      when 'obc' then 'obc'::public.social_category_enum
      when 'general' then 'general'::public.social_category_enum
      else null
    end as social_category,
    case
      when coalesce(nullif(btrim(s.raw->>'dob'), ''), nullif(btrim(s.raw->>'birthDate'), ''), nullif(btrim(s.raw->>'birthdate'), '')) ~ '^\\d{4}-\\d{2}-\\d{2}$'
      then case
        when to_char(to_date(coalesce(nullif(btrim(s.raw->>'dob'), ''), nullif(btrim(s.raw->>'birthDate'), ''), nullif(btrim(s.raw->>'birthdate'), '')), 'YYYY-MM-DD'), 'YYYY-MM-DD')
          = coalesce(nullif(btrim(s.raw->>'dob'), ''), nullif(btrim(s.raw->>'birthDate'), ''), nullif(btrim(s.raw->>'birthdate'), ''))
        then coalesce(nullif(btrim(s.raw->>'dob'), ''), nullif(btrim(s.raw->>'birthDate'), ''), nullif(btrim(s.raw->>'birthdate'), ''))::date
        else null
      end
      else null
    end as birth_date,
    case lower(regexp_replace(btrim(coalesce(s.raw->>'maritalStatus','')), '\\s+', ' ', 'g'))
      when 'married' then 'married'::public.marital_status_enum
      when 'unmarried' then 'single'::public.marital_status_enum
      when 'single' then 'single'::public.marital_status_enum
      when 'divorcee' then 'divorced'::public.marital_status_enum
      when 'divorced' then 'divorced'::public.marital_status_enum
      when 'widow/widower' then 'widowed'::public.marital_status_enum
      when 'widow' then 'widowed'::public.marital_status_enum
      when 'widower' then 'widowed'::public.marital_status_enum
      when 'widowed' then 'widowed'::public.marital_status_enum
      when 'separated' then 'separated'::public.marital_status_enum
      else null
    end as marital_status,
    case lower(btrim(coalesce(s.raw->>'gender','')))
      when 'male' then 'male'::public.person_gender
      when 'm' then 'male'::public.person_gender
      when 'female' then 'female'::public.person_gender
      when 'f' then 'female'::public.person_gender
      when 'other' then 'other'::public.person_gender
      else null
    end as gender,
    nullif(regexp_replace(
      btrim(coalesce(s.raw->'phones'->>0, s.raw->>'personalPhone', '')),
      '[^0-9+]', '', 'g'
    ), '') as phone,
    (
      select lower(btrim(e.value))
      from jsonb_array_elements_text(
        case
          when jsonb_typeof(s.raw->'email') = 'array' then s.raw->'email'
          when nullif(btrim(s.raw->>'email'),'') is not null then jsonb_build_array(s.raw->>'email')
          else '[]'::jsonb
        end
      ) with ordinality as e(value, ord)
      where e.value ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}$'
      order by (e.value ~* '@([A-Z0-9-]+\\.)*sansad\\.in$') asc, e.ord
      limit 1
    ) as email
  from source_rows s
)
update public.person p
set
  social_category = coalesce(n.social_category, p.social_category),
  birth_date = coalesce(n.birth_date, p.birth_date),
  marital_status = coalesce(n.marital_status, p.marital_status),
  gender = coalesce(n.gender, p.gender),
  phone = coalesce(n.phone, p.phone),
  email = coalesce(n.email, p.email),
  updated_at = now()
from normalised n
where p.id = n.id;
