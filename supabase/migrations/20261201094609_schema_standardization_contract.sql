-- Phase 3: remove legacy identity and person-profile columns.
-- Apply only after phase 2 and after the canonical application is deployed.
-- Preflight guards prevent dropping any newly populated legacy person data.

do $preflight$
begin
  if exists (
    select 1
    from public.geography_unit
    where source = 'openstreetmap'
      and (source_type is distinct from osm_type or source_id is distinct from osm_id::text)
  ) then
    raise exception 'OSM identity preflight failed: source identity differs from legacy OSM identity';
  end if;

  if exists (
    select 1
    from public.geography_unit
    where source = 'datameet'
    group by source, source_type,
      coalesce(source_id, nullif(metadata->>'source_id', ''))
    having coalesce(source_id, nullif(metadata->>'source_id', '')) is not null
       and count(*) > 1
  ) then
    raise exception 'Datameet source identity preflight failed: duplicate metadata identities found';
  end if;

  if exists (
    select 1 from public.person
    where source is distinct from source_system
  ) or exists (
    select 1 from public.governance
    where source is distinct from source_system
  ) then
    raise exception 'Source-column preflight failed: source and source_system are not synchronized';
  end if;

  if exists (
    select 1 from public.person
    where nullif(btrim(coalesce(biography, '')), '') is not null
       or nullif(btrim(coalesce(education, '')), '') is not null
       or nullif(btrim(coalesce(profession, '')), '') is not null
       or nullif(btrim(coalesce(qualification, '')), '') is not null
  ) then
    raise exception 'Person profile preflight failed: legacy biography/education/profession/qualification data is populated';
  end if;
end;
$preflight$;

-- Restore the complete Datameet source identity from metadata before removing
-- the redundant legacy OSM columns. This covers the 4,095 assembly records
-- whose source IDs were previously retained only in metadata.
update public.geography_unit
set source_id = nullif(metadata->>'source_id', '')
where source = 'datameet'
  and source_id is null
  and nullif(metadata->>'source_id', '') is not null;

do $identity_check$
begin
  if exists (
    select 1
    from public.geography_unit
    where source_id is not null
      and (source is null or source_type is null)
  ) then
    raise exception 'Geography identity check failed: source_id requires source and source_type';
  end if;

  if exists (
    select 1
    from public.geography_unit
    where source = 'datameet'
      and source_type is not null
      and source_id is null
  ) then
    raise exception 'Datameet identity check failed: one or more source IDs could not be recovered';
  end if;
end;
$identity_check$;

-- Canonical person/governance source indexes replace indexes on source_system.
drop index public.person_source_identity_unique;
create unique index person_source_identity_unique
  on public.person (source, source_id)
  where source is not null and source_id is not null;

drop index public.governance_source_identity_unique;
create unique index governance_source_identity_unique
  on public.governance (source, source_id)
  where source is not null and source_id is not null;

drop trigger if exists person_sync_legacy_source_system on public.person;
drop trigger if exists governance_sync_legacy_source_system on public.governance;
drop function public.sync_legacy_source_system();

alter table public.person drop column source_system;
alter table public.governance drop column source_system;

-- Preserve the existing RPC signatures for compatibility, but stop reading or
-- writing the removed person.biography column.
create or replace function public.create_person(
  p_name text,
  p_biography text default null,
  p_website text default null,
  p_image_url text default null,
  p_profile_user_id uuid default null,
  p_metadata jsonb default '{}'::jsonb
)
returns public.person
language plpgsql
security definer
set search_path to public
as $function$
declare
  v_row public.person;
  v_slug text;
  v_base_slug text;
  v_counter integer := 1;
begin
  perform public.require_governance_admin();
  if nullif(btrim(p_name), '') is null then
    raise exception 'Person name is required';
  end if;

  v_base_slug := public.slugify(btrim(p_name));
  if v_base_slug = '' then v_base_slug := 'person'; end if;
  v_slug := v_base_slug;

  while exists (select 1 from public.person where slug = v_slug) loop
    v_slug := v_base_slug || '-' || v_counter;
    v_counter := v_counter + 1;
  end loop;

  insert into public.person (
    name, slug, image_url, profile_user_id, website, metadata, created_by, updated_by
  )
  values (
    btrim(p_name),
    v_slug,
    nullif(btrim(p_image_url), ''),
    p_profile_user_id,
    nullif(btrim(p_website), ''),
    coalesce(p_metadata, '{}'::jsonb),
    auth.uid(),
    auth.uid()
  )
  returning * into v_row;

  return v_row;
end;
$function$;

create or replace function public.update_person(
  p_person_id uuid,
  p_name text,
  p_biography text default null,
  p_website text default null,
  p_image_url text default null,
  p_profile_user_id uuid default null,
  p_metadata jsonb default null
)
returns public.person
language plpgsql
security definer
set search_path to public
as $function$
declare
  v_row public.person;
begin
  perform public.require_governance_admin();

  if nullif(btrim(p_name), '') is null then
    raise exception 'Person name is required';
  end if;

  update public.person
  set name = btrim(p_name),
      website = nullif(btrim(p_website), ''),
      image_url = nullif(btrim(p_image_url), ''),
      profile_user_id = p_profile_user_id,
      metadata = coalesce(p_metadata, metadata),
      updated_by = auth.uid(),
      updated_at = now()
  where id = p_person_id
  returning * into v_row;

  if not found then
    raise exception 'Person not found';
  end if;

  return v_row;
end;
$function$;

create or replace function public.get_person_by_slug(p_slug text)
returns table(
  id uuid,
  name text,
  slug text,
  biography text,
  image_url text,
  website text,
  profile_user_id uuid
)
language sql
stable
set search_path to public, pg_catalog
as $function$
  select p.id, p.name, p.slug, null::text as biography,
         p.image_url, p.website, p.profile_user_id
  from public.person p
  where p.slug = p_slug
  limit 1;
$function$;

do $directory$
declare
  v_definition text;
begin
  select pg_get_functiondef(
    'public.get_governance_directory(text,text,text,uuid,uuid,uuid,integer)'::regprocedure
  ) into v_definition;

  if position('pr.biography as description' in v_definition) = 0 then
    raise exception 'Expected biography projection was not found in get_governance_directory';
  end if;

  v_definition := replace(
    v_definition,
    'pr.biography as description',
    'null::text as description'
  );
  execute v_definition;
end;
$directory$;

-- Canonical OSM geometry upsert. The old p_osm_timestamp argument remains
-- compatible with deployed backfill callers; identity is checked via source.
create or replace function public.admin_upsert_geography_geom(
  p_geography_id uuid,
  p_geojson jsonb,
  p_osm_timestamp timestamp with time zone default null
)
returns void
language plpgsql
security definer
set search_path to public, extensions
as $function$
declare
  g geometry;
  v_geometry_type text;
  fetched_at timestamptz := coalesce(p_osm_timestamp, now());
begin
  if p_geojson is null then
    raise exception 'GeoJSON is required';
  end if;

  g := st_setsrid(st_geomfromgeojson(p_geojson::text), 4326);

  if geometrytype(g) = 'GEOMETRYCOLLECTION' then
    g := st_collectionextract(g, 3);
  end if;

  if g is null or st_isempty(g) then
    raise exception 'GeoJSON does not contain polygon geometry';
  end if;

  g := st_multi(st_makevalid(g));
  v_geometry_type := geometrytype(g);

  if v_geometry_type <> 'MULTIPOLYGON' then
    raise exception 'Expected polygon geometry, received %', v_geometry_type;
  end if;

  update public.geography_unit
  set geom = g,
      metadata = jsonb_set(
        coalesce(metadata, '{}'::jsonb),
        '{osm_geometry_fetched_at}',
        to_jsonb(fetched_at),
        true
      )
  where id = p_geography_id
    and source = 'openstreetmap'
    and source_type = 'relation'
    and source_id is not null;

  if not found then
    raise exception 'Geography % is not an OpenStreetMap-backed relation', p_geography_id;
  end if;
end;
$function$;

-- Datameet imports now persist provider-neutral identity in source_type/source_id.
create or replace function public.import_political_geographies(p_features jsonb)
returns integer
language plpgsql
security definer
set search_path to public, extensions
as $function$
declare
  feature jsonb;
  p jsonb;
  geom_json jsonb;
  v_count integer := 0;
  v_source_id text;
  v_source_kind text;
  v_source_type text;
  v_state_code text;
  v_type text;
  v_name text;
  v_geom geometry(MultiPolygon, 4326);
  v_center jsonb;
  v_existing_id uuid;
begin
  for feature in
    select value from jsonb_array_elements(coalesce(p_features, '[]'::jsonb))
  loop
    p := coalesce(feature->'properties', '{}'::jsonb);
    geom_json := feature->'geometry';
    v_source_id := nullif(p->>'source_id', '');
    v_source_kind := coalesce(nullif(p->>'source_kind', ''), nullif(p->>'source_type', ''));
    v_state_code := nullif(p->>'state_code', '');
    v_type := coalesce(nullif(p->>'type', ''), nullif(p->>'geography_type', ''));
    v_name := nullif(p->>'name', '');

    v_source_type := coalesce(
      nullif(p->>'source_type', ''),
      case
        when v_type = 'parliamentary_constituency' then 'datameet_pc_2019'
        else 'datameet'
      end
    );

    if v_source_id is null or v_source_kind is null or v_source_type is null
       or v_type is null or v_name is null or geom_json is null then
      continue;
    end if;

    v_geom := st_multi(st_setsrid(st_geomfromgeojson(geom_json::text), 4326));
    if v_geom is null or st_isempty(v_geom) then
      continue;
    end if;

    v_center := st_asgeojson(st_pointonsurface(v_geom))::jsonb;

    select id into v_existing_id
    from public.geography_unit
    where source = 'datameet'
      and source_type = v_source_type
      and source_id = v_source_id
      and coalesce(metadata->>'state_code', '') = coalesce(v_state_code, '')
    limit 1;

    if v_existing_id is not null then
      update public.geography_unit
      set name = v_name,
          official_name = v_name,
          type = v_type,
          country_code = 'IN',
          source_type = v_source_type,
          source_id = v_source_id,
          source_url = p->>'source_url',
          metadata = jsonb_build_object(
            'source', 'datameet',
            'source_kind', v_source_kind,
            'source_id', v_source_id,
            'vintage', p->>'vintage',
            'state_name', p->>'state_name',
            'state_code', v_state_code,
            'constituency_number', p->>'constituency_number',
            'category', p->>'category',
            'wikidata_qid', p->>'wikidata_qid'
          ),
          geom = v_geom,
          center = v_center,
          category = 'political',
          updated_at = now()
      where id = v_existing_id;
    else
      insert into public.geography_unit (
        name, official_name, slug, type, category, country_code,
        parent_id, source_type, source_id, admin_level, source, source_url,
        metadata, geom, center
      )
      values (
        v_name, v_name, null, v_type, 'political', 'IN',
        null, v_source_type, v_source_id, null, 'datameet', p->>'source_url',
        jsonb_build_object(
          'source', 'datameet',
          'source_kind', v_source_kind,
          'source_id', v_source_id,
          'vintage', p->>'vintage',
          'state_name', p->>'state_name',
          'state_code', v_state_code,
          'constituency_number', p->>'constituency_number',
          'category', p->>'category',
          'wikidata_qid', p->>'wikidata_qid'
        ),
        v_geom,
        v_center
      );
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

-- Canonical upsert. Legacy p_osm_type/p_osm_id parameters are accepted only as
-- fallbacks for old callers; no OSM-specific columns are written.
create or replace function public.upsert_geography(
  p_id uuid default null,
  p_name text default null,
  p_official_name text default null,
  p_slug text default null,
  p_geography_type text default null,
  p_country_code text default 'IN',
  p_parent_id uuid default null,
  p_osm_type text default null,
  p_osm_id bigint default null,
  p_admin_level integer default null,
  p_source text default 'manual',
  p_source_url text default null,
  p_metadata jsonb default '{}'::jsonb,
  p_geojson jsonb default null,
  p_center jsonb default null,
  p_boundary_category text default null,
  p_source_type text default null,
  p_source_id text default null
)
returns public.geographies
language plpgsql
security definer
set search_path to public
as $function$
declare
  v_row public.geographies;
  v_id uuid;
  v_category text;
  v_source text;
  v_source_type text;
  v_source_id text;
begin
  perform public.require_governance_admin();

  if p_name is null or btrim(p_name) = '' then
    raise exception 'Geography name is required';
  end if;

  v_source := coalesce(nullif(btrim(p_source), ''), 'manual');
  v_category := coalesce(
    nullif(btrim(p_boundary_category), ''),
    case
      when p_geography_type in ('parliamentary_constituency', 'assembly_constituency') then 'political'
      when p_geography_type in ('metropolitan_area', 'local_government', 'municipality', 'municipal_corporation', 'nagar_panchayat', 'zone', 'ward') then 'local_government'
      else null
    end
  );
  v_source_type := coalesce(nullif(btrim(p_source_type), ''), nullif(btrim(p_osm_type), ''));
  v_source_id := coalesce(
    nullif(btrim(p_source_id), ''),
    case when p_osm_id is null then null else p_osm_id::text end
  );

  if p_id is null then
    insert into public.geography_unit (
      name, official_name, slug, type, category, country_code,
      parent_id, source_type, source_id, admin_level, source, source_url,
      metadata, geom, center, created_by, updated_by
    )
    values (
      btrim(p_name),
      nullif(btrim(p_official_name), ''),
      nullif(btrim(p_slug), ''),
      p_geography_type,
      coalesce(v_category, 'administrative'),
      coalesce(nullif(btrim(p_country_code), ''), 'IN'),
      p_parent_id,
      v_source_type,
      v_source_id,
      p_admin_level,
      v_source,
      nullif(btrim(p_source_url), ''),
      coalesce(p_metadata, '{}'::jsonb),
      case when p_geojson is null then null
           else st_multi(st_setsrid(st_geomfromgeojson(p_geojson::text), 4326)) end,
      p_center,
      auth.uid(),
      auth.uid()
    )
    returning id into v_id;
  else
    update public.geography_unit
    set name = btrim(p_name),
        official_name = case when p_official_name is null then official_name else nullif(btrim(p_official_name), '') end,
        slug = case when p_slug is null then slug else nullif(btrim(p_slug), '') end,
        type = coalesce(p_geography_type, type),
        category = coalesce(v_category, category),
        country_code = coalesce(nullif(btrim(p_country_code), ''), country_code),
        parent_id = p_parent_id,
        source_type = coalesce(v_source_type, source_type),
        source_id = coalesce(v_source_id, source_id),
        admin_level = p_admin_level,
        source = v_source,
        source_url = case when p_source_url is null then source_url else nullif(btrim(p_source_url), '') end,
        metadata = coalesce(metadata, '{}'::jsonb) || coalesce(p_metadata, '{}'::jsonb),
        geom = case when p_geojson is null then geom else st_multi(st_setsrid(st_geomfromgeojson(p_geojson::text), 4326)) end,
        center = coalesce(p_center, center),
        updated_by = auth.uid(),
        updated_at = now()
    where id = p_id
    returning id into v_id;

    if not found then
      raise exception 'Geography not found: %', p_id;
    end if;
  end if;

  select * into v_row
  from public.geographies
  where id = v_id;

  return v_row;
end;
$function$;

-- Backward-compatible overloads delegate to the canonical 18-argument RPC.
create or replace function public.upsert_geography(
  p_id uuid default null,
  p_name text default null,
  p_official_name text default null,
  p_slug text default null,
  p_geography_type text default null,
  p_country_code text default 'IN',
  p_parent_id uuid default null,
  p_osm_type text default null,
  p_osm_id bigint default null,
  p_admin_level integer default null,
  p_source text default 'manual',
  p_source_url text default null,
  p_metadata jsonb default '{}'::jsonb,
  p_geojson jsonb default null,
  p_center jsonb default null
)
returns public.geographies
language sql
security definer
set search_path to public
as $function$
  select public.upsert_geography(
    p_id, p_name, p_official_name, p_slug, p_geography_type, p_country_code,
    p_parent_id, p_osm_type, p_osm_id, p_admin_level, p_source, p_source_url,
    p_metadata, p_geojson, p_center, null::text, p_osm_type,
    case when p_osm_id is null then null else p_osm_id::text end
  );
$function$;

create or replace function public.upsert_geography(
  p_id uuid default null,
  p_name text default null,
  p_official_name text default null,
  p_slug text default null,
  p_geography_type text default null,
  p_country_code text default 'IN',
  p_parent_id uuid default null,
  p_osm_type text default null,
  p_osm_id bigint default null,
  p_admin_level integer default null,
  p_source text default 'manual',
  p_source_url text default null,
  p_metadata jsonb default '{}'::jsonb,
  p_geojson jsonb default null,
  p_center jsonb default null,
  p_boundary_category text default null
)
returns public.geographies
language sql
security definer
set search_path to public
as $function$
  select public.upsert_geography(
    p_id, p_name, p_official_name, p_slug, p_geography_type, p_country_code,
    p_parent_id, p_osm_type, p_osm_id, p_admin_level, p_source, p_source_url,
    p_metadata, p_geojson, p_center, p_boundary_category, p_osm_type,
    case when p_osm_id is null then null else p_osm_id::text end
  );
$function$;

-- Recreate the legacy read view using computed OSM aliases, then remove the
-- physical duplicate OSM columns and their redundant unique indexes.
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
  case when source = 'openstreetmap' then source_type else null end as osm_type,
  case
    when source = 'openstreetmap' and source_id ~ '^[0-9]+$' then source_id::bigint
    else null
  end as osm_id,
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

alter table public.geography_unit
  drop constraint jurisdiction_geography_osm_identity_unique;

drop index public.geographies_source_object_uidx;

alter table public.geography_unit
  drop column osm_type,
  drop column osm_id;

alter table public.geography_unit
  add constraint geography_unit_source_identity_check
  check (source_id is null or (source is not null and source_type is not null));

-- Remove legacy person profile fields only after the preflight confirms empty.
alter table public.person
  drop column biography,
  drop column education,
  drop column profession,
  drop column qualification;

-- Remove the temporary dual-write source compatibility columns.
drop trigger if exists person_sync_legacy_source_system on public.person;
drop trigger if exists governance_sync_legacy_source_system on public.governance;

-- The triggers were already removed above; these statements are intentionally
-- idempotent so a retry after a partially reviewed script remains safe.
drop function if exists public.sync_legacy_source_system();
-- source_system columns are dropped once below, after the compatibility triggers
-- and function have been removed.

-- Rename legacy geography constraints and indexes after the physical cutover.
alter table public.geography_unit rename constraint geographies_geography_type_check to geography_unit_type_check;
alter table public.geography_unit rename constraint geographies_boundary_category_check to geography_unit_category_check;
alter table public.geography_unit rename constraint geographies_status_check to geography_unit_status_check;
alter table public.geography_unit rename constraint jurisdiction_geography_created_by_fkey to geography_unit_created_by_fkey;
alter table public.geography_unit rename constraint jurisdiction_geography_parent_id_fkey to geography_unit_parent_id_fkey;
alter table public.geography_unit rename constraint jurisdiction_geography_updated_by_fkey to geography_unit_updated_by_fkey;
alter table public.geography_unit rename constraint jurisdiction_geography_pkey to geography_unit_pkey;

alter index public.geographies_boundary_category_idx rename to geography_unit_category_idx;
alter index public.geographies_source_identity_idx rename to geography_unit_source_identity_idx;
alter index public.geography_code_country_type_uidx rename to geography_unit_code_country_type_uidx;
alter index public.geography_source_identity_uidx rename to geography_unit_source_identity_uidx;
alter index public.idx_geographies_status_type rename to idx_geography_unit_status_type;
alter index public.jurisdiction_geography_geom_gist_idx rename to geography_unit_geom_gist_idx;
alter index public.jurisdiction_geography_name_idx rename to geography_unit_name_idx;
alter index public.jurisdiction_geography_parent_id_idx rename to geography_unit_parent_id_idx;
alter index public.jurisdiction_geography_type_parent_idx rename to geography_unit_type_parent_idx;

alter policy geographies_public_read on public.geography_unit rename to geography_unit_public_read;

-- Rename the service relationship constraints, indexes and RLS policies.
alter table public.person_service rename constraint person_service_affiliation_dates_chk to person_service_dates_chk;
alter table public.person_service rename constraint person_service_affiliation_person_id_fkey to person_service_person_id_fkey;
alter table public.person_service rename constraint person_service_affiliation_pkey to person_service_pkey;
alter table public.person_service rename constraint person_service_affiliation_service_id_fkey to person_service_service_id_fkey;
alter table public.person_service rename constraint person_service_affiliation_unique to person_service_unique;

alter index public.person_service_affiliation_person_dates_idx rename to person_service_person_dates_idx;
alter index public.person_service_affiliation_service_id_idx rename to person_service_service_id_idx;

alter policy person_service_affiliation_admin_write on public.person_service rename to person_service_admin_write;
alter policy person_service_affiliation_public_read on public.person_service rename to person_service_public_read;

comment on table public.geography_unit is
  'Canonical geography entity table using source/source_type/source_id identity.';
comment on view public.geographies is
  'Legacy compatibility view; osm_type and osm_id are derived from canonical source identity.';
comment on table public.person_service is
  'Canonical person-to-service relationship table.';

notify pgrst, 'reload schema';
