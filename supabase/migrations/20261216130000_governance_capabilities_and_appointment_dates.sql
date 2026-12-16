-- Governance capability flags and date-only appointment semantics.
-- Preserve existing timestamps as their UTC calendar dates.
alter table public.governance
  add column if not exists has_term boolean not null default false,
  add column if not exists has_department boolean not null default false,
  add column if not exists has_geography boolean not null default false;

drop index if exists public.position_appointment_person_position_start_date_uidx;

alter table public.position_appointment
  alter column started_at type date
    using case when started_at is null then null else (started_at at time zone 'UTC')::date end,
  alter column ended_at type date
    using case when ended_at is null then null else (ended_at at time zone 'UTC')::date end;

-- Preserve the existing uniqueness rule using the new date column directly.
create unique index position_appointment_person_position_start_date_uidx
  on public.position_appointment (person_id, position_id, started_at)
  where person_id is not null;

-- Keep the existing RPC signature for callers deployed before this migration.
-- The underlying columns are dates; timestamps are converted using UTC.
create or replace function public.update_position_appointment_dates(
  p_appointment_id uuid,
  p_started_at timestamptz,
  p_ended_at timestamptz default null
)
returns public.position_appointment
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row public.position_appointment;
begin
  perform public.require_governance_admin();

  if p_appointment_id is null then
    raise exception 'Appointment is required';
  end if;
  if p_started_at is not null
     and p_ended_at is not null
     and p_ended_at < p_started_at then
    raise exception 'End date cannot be earlier than start date';
  end if;

  update public.position_appointment
    set started_at = case when p_started_at is null then null else (p_started_at at time zone 'UTC')::date end,
        ended_at = case when p_ended_at is null then null else (p_ended_at at time zone 'UTC')::date end,
        updated_at = now(),
        updated_by = auth.uid()
    where id = p_appointment_id
    returning * into v_row;

  if not found then
    raise exception 'Appointment not found';
  end if;

  return v_row;
end;
$function$;

revoke all on function public.update_position_appointment_dates(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.update_position_appointment_dates(uuid, timestamptz, timestamptz) to authenticated;

-- Expand the person profile RPC without changing its stable route/API contract.
drop function if exists public.get_person_by_slug(text);
create function public.get_person_by_slug(p_slug text)
returns table(
  id uuid,
  name text,
  slug text,
  biography text,
  image_url text,
  website text,
  profile_user_id uuid,
  birth_date date,
  date_of_death date,
  gender text,
  marital_status text,
  social_category text,
  phone text,
  email text,
  address text,
  hometown text
)
language sql
stable
set search_path to public, pg_catalog
as $function$
  select
    p.id,
    p.name,
    p.slug,
    null::text as biography,
    p.image_url,
    p.website,
    p.profile_user_id,
    p.birth_date,
    p.date_of_death,
    p.gender::text,
    p.marital_status::text,
    p.social_category::text,
    p.phone,
    p.email,
    p.address,
    coalesce(hometown.official_name, hometown.name) as hometown
  from public.person p
  left join public.geographies hometown on hometown.id = p.hometown_geography_id
  where p.slug = p_slug
  limit 1;
$function$;

grant execute on function public.get_person_by_slug(text) to anon, authenticated;
revoke execute on function public.get_person_by_slug(text) from public;

-- Initialise capability flags from already-recorded data. These are defaults
-- for existing entities, not ongoing derived values; administrators can
-- subsequently change the flags independently of their records.
update public.governance g
set has_term = true
where exists (select 1 from public.governance_term gt where gt.governance_id = g.id);

update public.governance g
set has_department = true
where exists (
  select 1 from public.position p
  where p.appointing_organization_id = g.id
    and nullif(btrim(p.department), '') is not null
);

update public.governance g
set has_geography = true
where exists (
  select 1 from public.position p
  where p.appointing_organization_id = g.id
    and p.geography_id is not null
) or exists (
  select 1 from public.position_appointment pa
  where pa.organization_id = g.id
    and pa.geography_id is not null
);

-- Extend the appointment upsert RPC with canonical term support and nullable
-- individual dates. The new argument has a default, preserving old callers.
drop function if exists public.upsert_organization(uuid,uuid,text,uuid,text,uuid,timestamptz,timestamptz,boolean,boolean,uuid,text);

create function public.upsert_organization(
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
    raise exception 'Person not found.';
  end if;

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
    is_vacant, notes, created_by, updated_by
  )
  values(
    p_governance_id, p_position_governance_id, p_person_governance_id,
    v_started_at, v_ended_at, p_term_id,
    false, nullif(btrim(p_notes), ''), auth.uid(), auth.uid()
  )
  returning * into v_row;
  return v_row;
end;
$function$;

grant execute on function public.upsert_organization(uuid,uuid,text,uuid,text,uuid,timestamptz,timestamptz,boolean,boolean,uuid,text,uuid) to authenticated;
revoke execute on function public.upsert_organization(uuid,uuid,text,uuid,text,uuid,timestamptz,timestamptz,boolean,boolean,uuid,text,uuid) from anon, public;


-- Term-based appointments may have no individual start date. Include them in
-- the current governance context and expose the canonical term FK to the UI.
do $directory_context$
declare
  v_definition text;
begin
  select pg_get_functiondef(
    'public.get_governance_organization_context(uuid,timestamptz)'::regprocedure
  ) into v_definition;

  if position('pa.started_at <= p_at' in v_definition) = 0 then
    raise exception 'Could not locate appointment date filter in governance context RPC';
  end if;
  v_definition := replace(
    v_definition,
    'pa.started_at <= p_at',
    'coalesce(pa.started_at, gt.started_at) <= p_at'
  );
  v_definition := replace(
    v_definition,
    'pa.ended_at is null or pa.ended_at >= p_at',
    'coalesce(pa.ended_at, gt.ended_at) is null or coalesce(pa.ended_at, gt.ended_at) >= p_at'
  );
  if position('left join public.governance_term gt' in v_definition) = 0 then
    v_definition := replace(
      v_definition,
      'left join public.person per on per.id = pa.person_id',
      'left join public.person per on per.id = pa.person_id left join public.governance_term gt on gt.id = pa.term_id'
    );
  end if;

  if position('''term_id'', a.term_id' in v_definition) = 0 then
    v_definition := replace(
      v_definition,
      '''ended_at'', a.ended_at,',
      '''ended_at'', a.ended_at, ''term_id'', a.term_id,'
    );
  end if;

  if position('pa.started_at, pa.term_id' in v_definition) = 0 then
    v_definition := replace(
      v_definition,
      '      pa.started_at,',
      '      pa.started_at, pa.term_id,'
    );
  end if;

  execute v_definition;
end;
$directory_context$;

notify pgrst, 'reload schema';
