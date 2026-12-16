-- Appointment periods are selected per appointment, not inferred from the governance organization's capability flag.
-- Existing term-linked appointments become term-based; existing date appointments remain date-based.

alter table public.position_appointment
  add column if not exists appointment_basis text;

update public.position_appointment
set appointment_basis = case
  when term_id is null then 'date'
  when started_at is null and ended_at is null then 'term'
  else 'term_and_date'
end
where appointment_basis is null;

alter table public.position_appointment
  alter column appointment_basis set default 'date',
  alter column appointment_basis set not null;

alter table public.position_appointment
  drop constraint if exists position_appointment_appointment_basis_chk;

alter table public.position_appointment
  add constraint position_appointment_appointment_basis_chk
  check (
    (appointment_basis = 'date' and term_id is null)
    or (appointment_basis = 'term' and term_id is not null and started_at is null and ended_at is null)
    or (appointment_basis = 'term_and_date' and term_id is not null and started_at is not null)
  );

create or replace function public.validate_position_appointment_term()
returns trigger
language plpgsql
set search_path = public
as $function$
declare
  v_term_governance_id uuid;
begin
  new.appointment_basis := case
    when new.term_id is null then 'date'
    when new.started_at is null and new.ended_at is null then 'term'
    else 'term_and_date'
  end;

  if new.term_id is null then
    return new;
  end if;

  select governance_id into v_term_governance_id
  from public.governance_term
  where id = new.term_id;

  if v_term_governance_id is distinct from new.organization_id then
    raise exception 'Term governance does not match appointment governance.';
  end if;

  return new;
end;
$function$;

drop trigger if exists position_appointment_validate_term on public.position_appointment;
create trigger position_appointment_validate_term
before insert or update of organization_id, term_id, appointment_basis
on public.position_appointment
for each row execute function public.validate_position_appointment_term();

create or replace function public.upsert_organization(
  p_id uuid default null,
  p_governance_id uuid default null,
  p_person_name text default null,
  p_person_governance_id uuid default null,
  p_position_name text default 'Head',
  p_position_governance_id uuid default null,
  p_started_at timestamptz default null,
  p_ended_at timestamptz default null,
  p_is_vacant boolean default false,
  p_is_primary boolean default false,
  p_reports_to_id uuid default null,
  p_notes text default null,
  p_term_id uuid default null
) returns public.position_appointment
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row public.position_appointment;
  v_existing public.position_appointment;
  v_term_governance_id uuid;
  v_started_at date;
  v_ended_at date;
  v_appointment_basis text;
begin
  perform public.require_governance_admin();

  if p_started_at is not null then
    v_started_at := (p_started_at at time zone 'UTC')::date;
  end if;
  if p_ended_at is not null then
    v_ended_at := (p_ended_at at time zone 'UTC')::date;
  end if;
  if v_started_at is not null and v_ended_at is not null and v_ended_at < v_started_at then
    raise exception 'End date cannot be earlier than start date.';
  end if;

  v_appointment_basis := case
    when p_term_id is null then 'date'
    when v_started_at is null and v_ended_at is null then 'term'
    else 'term_and_date'
  end;

  if p_id is not null then
    select * into v_existing
    from public.position_appointment
    where id = p_id
    for update;
    if not found then raise exception 'Appointment not found.'; end if;
    if p_governance_id is distinct from v_existing.organization_id
       or p_position_governance_id is distinct from v_existing.position_id
       or p_person_governance_id is distinct from v_existing.person_id then
      raise exception 'When editing an appointment, the person, position and organization cannot be changed.';
    end if;
    if p_term_id is not null then
      select governance_id into v_term_governance_id
      from public.governance_term where id = p_term_id;
      if v_term_governance_id is distinct from v_existing.organization_id then
        raise exception 'Term governance does not match appointment governance.';
      end if;
    end if;
    update public.position_appointment
    set started_at = v_started_at,
        ended_at = v_ended_at,
        term_id = p_term_id,
        appointment_basis = v_appointment_basis,
        notes = nullif(btrim(p_notes), ''),
        updated_at = now(),
        updated_by = auth.uid()
    where id = p_id
    returning * into v_row;
    return v_row;
  end if;

  if p_governance_id is null or not exists (
    select 1 from public.governance where id = p_governance_id
  ) then raise exception 'Organization not found.'; end if;

  if p_position_governance_id is null or not exists (
    select 1 from public.position
    where id = p_position_governance_id
      and appointing_organization_id = p_governance_id
  ) then raise exception 'Position not found in this organization.'; end if;

  if p_is_vacant or p_person_governance_id is null then
    raise exception 'An existing person is required for a new appointment.';
  end if;
  if not exists (select 1 from public.person where id = p_person_governance_id) then
    raise exception 'Person not found.'; end if;

  if p_term_id is not null then
    select governance_id into v_term_governance_id
    from public.governance_term where id = p_term_id;
    if v_term_governance_id is distinct from p_governance_id then
      raise exception 'Term governance does not match appointment governance.';
    end if;
    if exists (
      select 1 from public.position_appointment
      where position_id = p_position_governance_id
        and person_id = p_person_governance_id
        and term_id = p_term_id
    ) then
      raise exception 'This person is already assigned to this position for the selected term.';
    end if;
  elsif v_started_at is not null and exists (
    select 1
    from public.position_appointment pa
    where pa.position_id = p_position_governance_id
      and pa.person_id = p_person_governance_id
      and pa.started_at = v_started_at
  ) then
    raise exception 'This person is already assigned to this position on the selected start date.';
  end if;

  insert into public.position_appointment(
    organization_id, position_id, person_id, started_at, ended_at, term_id,
    appointment_basis, is_vacant, notes, created_by, updated_by
  )
  values(
    p_governance_id, p_position_governance_id, p_person_governance_id,
    v_started_at, v_ended_at, p_term_id,
    v_appointment_basis, false, nullif(btrim(p_notes), ''), auth.uid(), auth.uid()
  )
  returning * into v_row;
  return v_row;
end;
$function$;

grant execute on function public.upsert_organization(uuid,uuid,text,uuid,text,uuid,timestamptz,timestamptz,boolean,boolean,uuid,text,uuid) to authenticated;
revoke execute on function public.upsert_organization(uuid,uuid,text,uuid,text,uuid,timestamptz,timestamptz,boolean,boolean,uuid,text,uuid) from anon, public;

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
      g.image_url, g.website, g.parent_entity_id, g.geography_id, 0 as depth
    from public.governance g
    where g.id = p_governance_id

    union all

    select
      g.id, g.name, g.slug, g.type::text as type, g.short_name, g.description,
      g.image_url, g.website, g.parent_entity_id, g.geography_id, o.depth + 1
    from public.governance g
    join orgs o on g.parent_entity_id = o.id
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
      pa.appointment_basis,
      case when pa.appointment_basis = 'term' then gt.started_at else pa.started_at end as started_at,
      case when pa.appointment_basis = 'term' then gt.ended_at else pa.ended_at end as ended_at,
      pa.term_id,
      gt.name as term_name,
      gt.started_at as term_started_at,
      gt.ended_at as term_ended_at
    from public.position_appointment pa
    join orgs o on o.id = pa.organization_id
    left join public.position pos on pos.id = pa.position_id
    left join public.person per on per.id = pa.person_id
    left join public.governance_term gt
      on gt.id = pa.term_id and gt.governance_id = pa.organization_id
    where
      (pa.appointment_basis = 'term'
        and gt.started_at <= p_at::date
        and (gt.ended_at is null or gt.ended_at >= p_at::date))
      or
      (pa.appointment_basis = 'date'
        and pa.started_at <= p_at::date
        and (pa.ended_at is null or pa.ended_at >= p_at::date))
      or
      (pa.appointment_basis = 'term_and_date'
        and gt.started_at <= p_at::date
        and (gt.ended_at is null or gt.ended_at >= p_at::date)
        and pa.started_at <= p_at::date
        and (pa.ended_at is null or pa.ended_at >= p_at::date))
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
          'appointment_basis', a.appointment_basis,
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
