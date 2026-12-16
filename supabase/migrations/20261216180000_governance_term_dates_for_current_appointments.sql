create or replace function public.get_governance_organization_context(
  p_governance_id uuid,
  p_at timestamptz default now()
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $function$
  with recursive orgs as (
    select
      g.id, g.name, g.slug, g.type::text as type, g.short_name, g.description,
      g.image_url, g.website, g.parent_entity_id, g.geography_id,
      (coalesce(g.has_term, false) or coalesce(g.display_term, false)) as has_term,
      0 as depth
    from public.governance g
    where g.id = p_governance_id

    union all

    select
      g.id, g.name, g.slug, g.type::text as type, g.short_name, g.description,
      g.image_url, g.website, g.parent_entity_id, g.geography_id,
      (coalesce(g.has_term, false) or coalesce(g.display_term, false)) as has_term,
      o.depth + 1
    from public.governance g
    join orgs o on g.parent_entity_id = o.id
  ),
  latest_terms as (
    select distinct on (gt.governance_id)
      gt.governance_id,
      gt.id as term_id,
      gt.name as term_name,
      gt.started_at as term_started_at,
      gt.ended_at as term_ended_at
    from public.governance_term gt
    join orgs o on o.id = gt.governance_id
    where o.has_term
    order by
      gt.governance_id,
      case
        when gt.started_at <= p_at::date
          and (gt.ended_at is null or gt.ended_at >= p_at::date)
        then 0 else 1
      end,
      gt.started_at desc nulls last,
      gt.created_at desc
  ),
  current_appointments as (
    select
      pa.id as appointment_id,
      pa.organization_id,
      pa.position_id,
      pos.name as position_name,
      pos.slug as position_slug,
      pos.image_url as position_avatar_url,
      pa.person_id,
      per.name as person_name,
      per.slug as person_slug,
      per.image_url as person_avatar_url,
      pos.reports_to_position_id,
      pa.is_vacant,
      coalesce(pa.is_primary, false) as is_primary,
      case when o.has_term then lt.term_started_at else pa.started_at end as started_at,
      case when o.has_term then lt.term_ended_at else pa.ended_at end as ended_at,
      pa.term_id,
      lt.term_name,
      lt.term_started_at,
      lt.term_ended_at
    from public.position_appointment pa
    join orgs o on o.id = pa.organization_id
    left join latest_terms lt on lt.governance_id = o.id
    left join public.position pos on pos.id = pa.position_id
    left join public.person per on per.id = pa.person_id
    where (
      (o.has_term and pa.term_id = lt.term_id)
      or (
        not o.has_term
        and pa.started_at <= p_at::date
        and (pa.ended_at is null or pa.ended_at >= p_at::date)
      )
    )
  )
  select jsonb_build_object(
    'organizations', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'name', o.name,
          'slug', o.slug,
          'type', o.type,
          'short_name', o.short_name,
          'description', o.description,
          'image_url', o.image_url,
          'website', o.website,
          'parent_entity_id', o.parent_entity_id,
          'geography_id', o.geography_id,
          'depth', o.depth,
          'position_count', (
            select count(*) from current_appointments a
            where a.organization_id = o.id
          ),
          'filled_position_count', (
            select count(*) from current_appointments a
            where a.organization_id = o.id
              and not a.is_vacant
              and a.person_id is not null
          )
        ) order by o.depth, o.name
      ) from orgs o
    ), '[]'::jsonb),
    'appointments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'appointment_id', a.appointment_id,
          'organization_id', a.organization_id,
          'position_id', a.position_id,
          'position_name', a.position_name,
          'position_slug', a.position_slug,
          'position_avatar_url', a.position_avatar_url,
          'person_id', a.person_id,
          'person_name', a.person_name,
          'person_slug', a.person_slug,
          'person_avatar_url', a.person_avatar_url,
          'reports_to_position_id', a.reports_to_position_id,
          'is_vacant', a.is_vacant,
          'is_primary', a.is_primary,
          'started_at', a.started_at,
          'ended_at', a.ended_at,
          'term_id', a.term_id,
          'term_name', a.term_name,
          'term_started_at', a.term_started_at,
          'term_ended_at', a.term_ended_at,
          'organization_name', org.name,
          'organization_slug', org.slug,
          'organization_depth', org.depth,
          'reports_to', case when rt.appointment_id is null then null else jsonb_build_object(
            'appointment_id', rt.appointment_id,
            'position_id', rt.position_id,
            'position_name', rt.position_name,
            'person_id', rt.person_id,
            'person_name', rt.person_name,
            'organization_id', rt.organization_id,
            'organization_name', rorg.name,
            'organization_slug', rorg.slug
          ) end
        ) order by org.depth, a.position_name, a.is_primary desc, a.person_name
      )
      from current_appointments a
      join orgs org on org.id = a.organization_id
      left join lateral (
        select rt.*
        from current_appointments rt
        where rt.position_id = a.reports_to_position_id
        order by rt.is_primary desc, rt.started_at desc nulls last, rt.appointment_id desc
        limit 1
      ) rt on true
      left join orgs rorg on rorg.id = rt.organization_id
    ), '[]'::jsonb)
  );
$function$;

notify pgrst, 'reload schema';
