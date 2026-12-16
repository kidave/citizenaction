-- Idempotent person-detail normalisation from complete raw Digital Sansad payloads.
-- Run in Supabase SQL Editor after raw payloads have been imported.
-- Source payloads are never modified. Existing canonical values are retained
-- whenever the source does not provide a recognised value.

with source_rows as (
  select
    p.id,
    case
      when p.metadata->'source_payloads' ? 'lok_sabha_member' then 'lok_sabha'
      else 'rajya_sabha'
    end as house,
    coalesce(
      p.metadata->'source_payloads'->'lok_sabha_member',
      p.metadata->'source_payloads'->'rajya_sabha_member'
    ) as raw
  from public.person p
  where p.metadata->'source_payloads' ? 'lok_sabha_member'
     or p.metadata->'source_payloads' ? 'rajya_sabha_member'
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
      when coalesce(nullif(btrim(s.raw->>'dob'), ''), nullif(btrim(s.raw->>'birthDate'), ''), nullif(btrim(s.raw->>'birthdate'), '')) ~ '^\d{4}-\d{2}-\d{2}$'
      then case
        when to_char(to_date(coalesce(nullif(btrim(s.raw->>'dob'), ''), nullif(btrim(s.raw->>'birthDate'), ''), nullif(btrim(s.raw->>'birthdate'), '')), 'YYYY-MM-DD'), 'YYYY-MM-DD')
          = coalesce(nullif(btrim(s.raw->>'dob'), ''), nullif(btrim(s.raw->>'birthDate'), ''), nullif(btrim(s.raw->>'birthdate'), ''))
        then coalesce(nullif(btrim(s.raw->>'dob'), ''), nullif(btrim(s.raw->>'birthDate'), ''), nullif(btrim(s.raw->>'birthdate'), ''))::date
        else null
      end
      else null
    end as birth_date,
    case lower(regexp_replace(btrim(coalesce(s.raw->>'maritalStatus', s.raw->>'marital_status', '')), '\s+', ' ', 'g'))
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
    coalesce(
      (regexp_match(coalesce(s.raw->>'personalPhone',''), '([0-9]{10,12})[[:space:]]*\\(M\\)', 'i'))[1],
      (
        select (regexp_match(candidate.value, '([0-9]{10,12})[[:space:]]*\\(M\\)', 'i'))[1]
        from (
          select value, ord
          from jsonb_array_elements_text(
            case when jsonb_typeof(s.raw->'phones')='array' then s.raw->'phones'
                 else '[]'::jsonb end
          ) with ordinality as phone(value,ord)
          union all
          select value, ord
          from jsonb_array_elements_text(
            case when jsonb_typeof(s.raw->'phone')='array' then s.raw->'phone'
                 else '[]'::jsonb end
          ) with ordinality as phone(value,ord)
        ) candidate
        where candidate.value ~* '[0-9]{10,12}[[:space:]]*\\(M\\)'
        order by candidate.ord
        limit 1
      )
    ) as phone,
    (
      select lower(btrim(candidate.value))
      from (
        select e.value, e.ord, 1 as field_order
        from jsonb_array_elements_text(
          case when jsonb_typeof(s.raw->'email') = 'array' then s.raw->'email'
               when nullif(btrim(s.raw->>'email'),'') is not null then jsonb_build_array(s.raw->>'email')
               else '[]'::jsonb end
        ) with ordinality as e(value, ord)
        union all
        select e.value, e.ord, 2
        from jsonb_array_elements_text(
          case when jsonb_typeof(s.raw->'emails') = 'array' then s.raw->'emails'
               when nullif(btrim(s.raw->>'emails'),'') is not null then jsonb_build_array(s.raw->>'emails')
               else '[]'::jsonb end
        ) with ordinality as e(value, ord)
        union all
        select e.value, e.ord, 3
        from jsonb_array_elements_text(
          case when jsonb_typeof(s.raw->'personalEmail') = 'array' then s.raw->'personalEmail'
               when nullif(btrim(s.raw->>'personalEmail'),'') is not null then jsonb_build_array(s.raw->>'personalEmail')
               else '[]'::jsonb end
        ) with ordinality as e(value, ord)
        union all
        select e.value, e.ord, 4
        from jsonb_array_elements_text(
          case when jsonb_typeof(s.raw->'emailID') = 'array' then s.raw->'emailID'
               when nullif(btrim(s.raw->>'emailID'),'') is not null then jsonb_build_array(s.raw->>'emailID')
               else '[]'::jsonb end
        ) with ordinality as e(value, ord)
        union all
        select e.value, e.ord, 5
        from jsonb_array_elements_text(
          case when jsonb_typeof(s.raw->'emailId') = 'array' then s.raw->'emailId'
               when nullif(btrim(s.raw->>'emailId'),'') is not null then jsonb_build_array(s.raw->>'emailId')
               else '[]'::jsonb end
        ) with ordinality as e(value, ord)
        union all
        select e.value, e.ord, 6
        from jsonb_array_elements_text(
          case when jsonb_typeof(s.raw->'emailAddress') = 'array' then s.raw->'emailAddress'
               when nullif(btrim(s.raw->>'emailAddress'),'') is not null then jsonb_build_array(s.raw->>'emailAddress')
               else '[]'::jsonb end
        ) with ordinality as e(value, ord)
      ) candidate
      where candidate.value ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
      order by (candidate.value ~* '@([A-Z0-9-]+\.)*sansad\.in$') asc,
               candidate.field_order, candidate.ord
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
