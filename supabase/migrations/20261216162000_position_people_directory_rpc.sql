-- Server-side, deduplicated people directory for term-based positions.
create or replace function public.get_position_people_directory(
  p_position_id uuid,
  p_search text default null,
  p_term_ids uuid[] default null,
  p_status text default 'all',
  p_geography_id uuid default null,
  p_gender text default null,
  p_marital_status text default null,
  p_min_age integer default null,
  p_max_age integer default null,
  p_hometown_id uuid default null,
  p_address_search text default null,
  p_page integer default 1,
  p_page_size integer default 20
)
returns table(
  person_id uuid,
  person_name text,
  person_slug text,
  person_image_url text,
  gender text,
  marital_status text,
  birth_date date,
  hometown text,
  address text,
  appointments jsonb,
  total_count bigint
)
language sql
stable
security invoker
set search_path = public
as $function$
  with recursive geography_tree as (
    select g.id
    from public.geographies g
    where g.id = p_geography_id
    union all
    select child.id
    from public.geographies child
    join geography_tree parent on child.parent_id = parent.id
  ),
  hometown_tree as (
    select g.id
    from public.geographies g
    where g.id = p_hometown_id
    union all
    select child.id
    from public.geographies child
    join hometown_tree parent on child.parent_id = parent.id
  ),
  appointment_rows as (
    select
      pa.person_id,
      pa.id as appointment_id,
      pa.term_id,
      gt.name as term_name,
      pa.started_at,
      pa.ended_at,
      pa.notes,
      pa.official_phone,
      pa.official_email,
      pa.address as appointment_address,
      pa.geography_id as appointment_geography_id,
      coalesce(ag.official_name, ag.name) as appointment_geography_name,
      pa.lat,
      pa.lng,
      (pa.started_at <= current_date and (pa.ended_at is null or pa.ended_at >= current_date)) as is_current,
      (pa.ended_at < current_date) as is_former
    from public.position_appointment pa
    left join public.governance_term gt on gt.id = pa.term_id
    left join public.geographies ag on ag.id = pa.geography_id
    where pa.position_id = p_position_id
      and pa.person_id is not null
      and not pa.is_vacant
  ),
  person_appointments as (
    select
      ar.person_id,
      jsonb_agg(
        jsonb_build_object(
          'appointment_id', ar.appointment_id,
          'term_id', ar.term_id,
          'term_name', ar.term_name,
          'started_at', ar.started_at,
          'ended_at', ar.ended_at,
          'notes', ar.notes,
          'official_phone', ar.official_phone,
          'official_email', ar.official_email,
          'address', ar.appointment_address,
          'geography_id', ar.appointment_geography_id,
          'geography_name', ar.appointment_geography_name,
          'lat', ar.lat,
          'lng', ar.lng
        ) order by coalesce(ar.started_at, (select gt.started_at from public.governance_term gt where gt.id = ar.term_id)) desc nulls last, ar.appointment_id desc
      ) as appointments,
      bool_or(ar.is_current) as has_current_appointment,
      bool_or(ar.is_former) as has_former_appointment,
      bool_or(ar.term_id = any(coalesce(p_term_ids, '{}'::uuid[]))) as matches_term,
      bool_or(ar.appointment_geography_id in (select id from geography_tree)) as matches_geography,
      bool_or(
        lower(coalesce(ar.appointment_address, '')) like '%' || lower(coalesce(p_address_search, '')) || '%'
      ) as matches_appointment_address
    from appointment_rows ar
    group by ar.person_id
  ),
  filtered_people as (
    select
      p.id,
      p.name,
      p.slug,
      p.image_url,
      p.gender::text as gender,
      p.marital_status::text as marital_status,
      p.birth_date,
      coalesce(hometown.official_name, hometown.name) as hometown,
      p.address,
      pa.appointments,
      pa.has_current_appointment,
      pa.has_former_appointment
    from public.person p
    join person_appointments pa on pa.person_id = p.id
    left join public.geographies hometown on hometown.id = p.hometown_geography_id
    where (nullif(btrim(p_search), '') is null or p.name ilike '%' || btrim(p_search) || '%')
      and (p_term_ids is null or cardinality(p_term_ids) = 0 or pa.matches_term)
      and (
        p_status is null or p_status = 'all'
        or (p_status = 'current' and pa.has_current_appointment)
        or (p_status = 'former' and not pa.has_current_appointment and pa.has_former_appointment)
      )
      and (p_geography_id is null or pa.matches_geography)
      and (p_gender is null or p_gender = '' or p.gender::text = p_gender)
      and (p_marital_status is null or p_marital_status = '' or p.marital_status::text = p_marital_status)
      and (p_min_age is null or (p.birth_date is not null and extract(year from age(current_date, p.birth_date)) >= p_min_age))
      and (p_max_age is null or (p.birth_date is not null and extract(year from age(current_date, p.birth_date)) <= p_max_age))
      and (p_hometown_id is null or p.hometown_geography_id in (select id from hometown_tree))
      and (
        nullif(btrim(p_address_search), '') is null
        or coalesce(p.address, '') ilike '%' || btrim(p_address_search) || '%'
        or pa.matches_appointment_address
      )
  )
  select
    fp.id,
    fp.name,
    fp.slug,
    fp.image_url,
    fp.gender,
    fp.marital_status,
    fp.birth_date,
    fp.hometown,
    fp.address,
    fp.appointments,
    count(*) over() as total_count
  from filtered_people fp
  order by fp.name, fp.id
  limit greatest(1, least(coalesce(p_page_size, 20), 100))
  offset (greatest(1, coalesce(p_page, 1)) - 1) * greatest(1, least(coalesce(p_page_size, 20), 100));
$function$;

revoke all on function public.get_position_people_directory(uuid, text, uuid[], text, uuid, text, text, integer, integer, uuid, text, integer, integer) from public;
grant execute on function public.get_position_people_directory(uuid, text, uuid[], text, uuid, text, text, integer, integer, uuid, text, integer, integer) to anon, authenticated;

notify pgrst, 'reload schema';
