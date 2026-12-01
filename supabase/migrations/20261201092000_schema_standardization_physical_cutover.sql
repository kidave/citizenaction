-- Phase 2: switch the canonical API name to a physical table.
-- Apply only after the application branch using public.geography_unit is deployed.
-- Legacy names remain as simple, automatically updatable compatibility views.

drop view public.geography_unit;
alter table public.geographies rename to geography_unit;
alter table public.geography_unit rename column geography_type to type;
alter table public.geography_unit rename column boundary_category to category;

grant select on public.geography_unit to anon, authenticated, service_role;
grant insert, update, delete on public.geography_unit to service_role;

create or replace view public.geographies
with (security_invoker = true)
as
select
  id,
  name,
  official_name,
  slug,
  type as geography_type,
  country_code,
  parent_id,
  osm_type,
  osm_id,
  admin_level,
  source,
  source_url,
  metadata,
  geom,
  center,
  created_by,
  updated_by,
  created_at,
  updated_at,
  category as boundary_category,
  other_names,
  status,
  source_type,
  source_id,
  code
from public.geography_unit;

grant select on public.geographies to anon, authenticated, service_role;
grant insert, update, delete on public.geographies to service_role;

-- The table's composite type is renamed with the table. Recreate the four
-- composite-returning RPCs so they return the legacy view row type. Their
-- existing bodies remain valid because the compatibility view is updatable.
do $migration$
declare
  r record;
  v_definition text;
begin
  for r in
    select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as identity_args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('upsert_geography', 'update_geography_aliases')
    order by p.proname, p.oid::regprocedure::text
  loop
    v_definition := pg_get_functiondef(r.oid);
    v_definition := regexp_replace(
      v_definition,
      'RETURNS[[:space:]]+(public\.)?geography_unit([[:space:]]|$)',
      'RETURNS public.geographies\2',
      'i'
    );

    if position('RETURNS public.geographies' in v_definition) = 0 then
      raise exception 'Could not rebind % to the compatibility view row type', r.proname;
    end if;

    execute format('drop function public.%I(%s)', r.proname, r.identity_args);
    execute v_definition;

    execute format('revoke all on function public.%I(%s) from public, anon', r.proname, r.identity_args);
    execute format('grant execute on function public.%I(%s) to authenticated, service_role', r.proname, r.identity_args);
  end loop;
end;
$migration$;

drop view public.person_service;
alter table public.person_service_affiliation rename to person_service;

grant select on public.person_service to anon, authenticated, service_role;
grant insert, update, delete on public.person_service to service_role;

create or replace view public.person_service_affiliation
with (security_invoker = true)
as
select
  id,
  person_id,
  service_id,
  started_at,
  ended_at,
  specialisation,
  notes,
  created_at,
  updated_at
from public.person_service;

grant select on public.person_service_affiliation to anon, authenticated, service_role;
grant insert, update, delete on public.person_service_affiliation to service_role;

comment on table public.geography_unit is
  'Canonical geography entity table. PostGIS reserves public.geography for its geography data type.';
comment on view public.geographies is
  'Legacy compatibility view. Use public.geography_unit for new application code.';
comment on table public.person_service is
  'Canonical person-to-service relationship table.';
comment on view public.person_service_affiliation is
  'Legacy compatibility view. Use public.person_service for new application code.';

notify pgrst, 'reload schema';
