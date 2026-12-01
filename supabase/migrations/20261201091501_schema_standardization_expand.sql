-- Phase 1: expose canonical names without breaking the currently deployed clients.
-- The physical table/legacy columns remain in place until the contract migration
-- is deployed after all application and Edge Function callers have moved.

alter table public.geographies
  add column if not exists code text;

create unique index if not exists geography_code_country_type_uidx
  on public.geographies (country_code, geography_type, code)
  where code is not null and btrim(code) <> '';

create unique index if not exists geography_source_identity_uidx
  on public.geographies (source, source_type, source_id)
  where source_id is not null;

create or replace view public.geography_unit
with (security_invoker = true)
as
select
  id, name, official_name, slug,
  geography_type as type,
  country_code, parent_id, admin_level, source, source_url, metadata, geom, center,
  created_by, updated_by, created_at, updated_at,
  boundary_category as category,
  other_names, status, source_type, source_id, code
from public.geographies;

grant select on public.geography_unit to anon, authenticated, service_role;
grant insert, update, delete on public.geography_unit to service_role;

alter table public.person add column if not exists source text;
alter table public.governance add column if not exists source text;

update public.person
set source = source_system
where source is null and source_system is not null;

update public.governance
set source = source_system
where source is null and source_system is not null;

create or replace function public.sync_legacy_source_system()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $function$
begin
  if tg_op = 'INSERT' then
    new.source := coalesce(new.source, new.source_system);
    new.source_system := coalesce(new.source_system, new.source);
  else
    if new.source is distinct from old.source
       and new.source_system is not distinct from old.source_system then
      new.source_system := new.source;
    elsif new.source_system is distinct from old.source_system
       and new.source is not distinct from old.source then
      new.source := new.source_system;
    elsif new.source is distinct from new.source_system then
      raise exception 'source and source_system must match during the compatibility period';
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function public.sync_legacy_source_system() from public, anon, authenticated, service_role;

drop trigger if exists person_sync_legacy_source_system on public.person;
create trigger person_sync_legacy_source_system
before insert or update of source, source_system on public.person
for each row execute function public.sync_legacy_source_system();

drop trigger if exists governance_sync_legacy_source_system on public.governance;
create trigger governance_sync_legacy_source_system
before insert or update of source, source_system on public.governance
for each row execute function public.sync_legacy_source_system();

create or replace function public.set_geography_code(p_geography_id uuid, p_code text)
returns text
language plpgsql
security definer
set search_path = public, pg_catalog
as $function$
declare
  v_code text := nullif(btrim(p_code), '');
begin
  perform public.require_governance_admin();

  update public.geography_unit
  set code = v_code, updated_at = now(), updated_by = auth.uid()
  where id = p_geography_id
  returning code into v_code;

  if not found then
    raise exception 'Geography not found: %', p_geography_id;
  end if;

  return v_code;
end;
$function$;

revoke all on function public.set_geography_code(uuid, text) from public, anon;
grant execute on function public.set_geography_code(uuid, text) to authenticated, service_role;

create or replace function public.export_geographies_geojson(
  p_after_id uuid default null,
  p_limit integer default 250
)
returns jsonb
language sql
stable
set search_path = public, pg_catalog
as $function$
  with batch as materialized (
    select
      g.id, g.geom, g.name, g.official_name, g.other_names, g.parent_id,
      g.category, g.type, g.source, g.source_type, g.source_id, g.source_url,
      g.admin_level, g.status, g.code
    from public.geography_unit as g
    where g.geom is not null
      and (p_after_id is null or g.id > p_after_id)
    order by g.id
    limit least(greatest(coalesce(p_limit, 250), 1), 500)
  ),
  features as (
    select
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'type', 'Feature',
            'id', b.id::text,
            'geometry', st_asgeojson(st_force2d(b.geom), 6)::jsonb,
            'properties', jsonb_build_object(
              'id', b.id::text,
              'name', b.name,
              'official_name', b.official_name,
              'other_names', b.other_names,
              'parent_id', b.parent_id::text,
              'type', b.type,
              'category', b.category,
              'source', b.source,
              'source_type', b.source_type,
              'source_id', b.source_id,
              'source_url', b.source_url,
              'admin_level', b.admin_level,
              'status', b.status,
              'code', b.code,
              -- Keep these aliases during the MapTiler tileset transition.
              'geography_type', b.type,
              'boundary_category', b.category,
              'osm_type', case when b.source = 'openstreetmap' then b.source_type else null end,
              'osm_id', case when b.source = 'openstreetmap' and b.source_id ~ '^[0-9]+$' then b.source_id::bigint else null end
            )
          )
          order by b.id
        ),
        '[]'::jsonb
      ) as items,
      count(*) as batch_count,
      (select b2.id::text from batch as b2 order by b2.id desc limit 1) as next_after_id
    from batch as b
  )
  select jsonb_build_object(
    'type', 'FeatureCollection',
    'features', features.items,
    'next_after_id', features.next_after_id,
    'has_more', features.batch_count = least(greatest(coalesce(p_limit, 250), 1), 500)
  )
  from features;
$function$;

create or replace view public.person_service
with (security_invoker = true)
as
select id, person_id, service_id, started_at, ended_at, specialisation, notes, created_at, updated_at
from public.person_service_affiliation;

grant select on public.person_service to anon, authenticated, service_role;

comment on view public.geography_unit is
  'Canonical geography API. Backed by public.geographies during the compatibility rollout.';
comment on view public.person_service is
  'Canonical person-to-service relationship API. Backed by person_service_affiliation during the compatibility rollout.';
