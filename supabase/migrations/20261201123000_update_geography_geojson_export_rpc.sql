-- Consolidate the geography API on one physical table: public.geographies.
-- Preserve every row and primary key. Foreign keys follow the table rename automatically.
-- Legacy view consumers are rebound to canonical columns before the views are removed.

DO $preflight$
DECLARE v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='geography_boundary';
  IF v_relkind IS DISTINCT FROM 'r' THEN RAISE EXCEPTION 'Expected public.geography_boundary to be the physical table'; END IF;

  SELECT c.relkind INTO v_relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='geographies';
  IF v_relkind IS DISTINCT FROM 'v' THEN RAISE EXCEPTION 'Expected public.geographies to be the legacy compatibility view'; END IF;

  SELECT c.relkind INTO v_relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='geography_unit';
  IF v_relkind IS DISTINCT FROM 'v' THEN RAISE EXCEPTION 'Expected public.geography_unit to be the compatibility view'; END IF;
END;
$preflight$;

CREATE TEMP TABLE _geographies_migration_baseline ON COMMIT DROP AS
SELECT
  count(*)::bigint AS row_count,
  count(*) FILTER (WHERE geom IS NOT NULL)::bigint AS geometry_count,
  count(*) FILTER (WHERE source_id IS NOT NULL)::bigint AS source_identity_count,
  (SELECT count(*) FROM pg_constraint WHERE contype='f' AND confrelid='public.geography_boundary'::regclass)::bigint AS inbound_fk_count
FROM public.geography_boundary;

CREATE TEMP TABLE _geographies_function_definitions ON COMMIT DROP AS
SELECT
  p.oid,
  p.proname,
  ('public.' || p.oid::regprocedure::text) AS signature,
  pg_get_functiondef(p.oid) AS definition,
  p.prorettype = 'public.geographies'::regtype AS returns_legacy_view,
  p.proacl AS acl,
  p.proowner AS owner_oid,
  p.pronargs
FROM pg_proc p
JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f'
  AND (
    p.prosrc LIKE '%public.geographies%'
    OR p.prosrc LIKE '%public.geography_boundary%'
    OR p.prosrc LIKE '%public.geography_unit%'
    OR p.prorettype = 'public.geographies'::regtype
  );

DO $drop_view_return_functions$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT * FROM _geographies_function_definitions
    WHERE returns_legacy_view
    ORDER BY pronargs, signature
  LOOP
    EXECUTE format('DROP FUNCTION %s', r.signature);
  END LOOP;
END;
$drop_view_return_functions$;

DROP VIEW public.geography_unit;
DROP VIEW public.geographies;

ALTER TABLE public.geography_boundary RENAME TO geographies;

ALTER TABLE public.geographies RENAME CONSTRAINT geography_boundary_pkey TO geographies_pkey;
ALTER TABLE public.geographies RENAME CONSTRAINT geography_boundary_category_check TO geographies_category_check;
ALTER TABLE public.geographies RENAME CONSTRAINT geography_boundary_parent_id_fkey TO geographies_parent_id_fkey;
ALTER TABLE public.geographies RENAME CONSTRAINT geography_boundary_source_identity_check TO geographies_source_identity_check;
ALTER TABLE public.geographies RENAME CONSTRAINT geography_boundary_status_check TO geographies_status_check;
ALTER TABLE public.geographies RENAME CONSTRAINT geography_boundary_type_check TO geographies_type_check;
ALTER TABLE public.geographies RENAME CONSTRAINT geography_boundary_created_by_fkey TO geographies_created_by_fkey;
ALTER TABLE public.geographies RENAME CONSTRAINT geography_boundary_updated_by_fkey TO geographies_updated_by_fkey;

ALTER INDEX public.geography_boundary_category_idx RENAME TO geographies_category_idx;
ALTER INDEX public.geography_boundary_code_country_type_uidx RENAME TO geographies_code_country_type_uidx;
ALTER INDEX public.geography_boundary_geom_gist_idx RENAME TO geographies_geom_gist_idx;
ALTER INDEX public.geography_boundary_name_idx RENAME TO geographies_name_idx;
ALTER INDEX public.geography_boundary_parent_id_idx RENAME TO geographies_parent_id_idx;
ALTER INDEX public.geography_boundary_source_identity_idx RENAME TO geographies_source_identity_idx;
ALTER INDEX public.geography_boundary_source_identity_uidx RENAME TO geographies_source_identity_uidx;
ALTER INDEX public.geography_boundary_type_parent_idx RENAME TO geographies_type_parent_idx;
ALTER INDEX public.idx_geography_boundary_status_type RENAME TO idx_geographies_status_type;

ALTER POLICY geography_boundary_public_read ON public.geographies RENAME TO geographies_public_read;

-- Keep the previous application REST relation available during the app rollout.
-- It is an automatically updatable security-invoker view over the canonical table.
CREATE VIEW public.geography_boundary
WITH (security_invoker = true)
AS SELECT * FROM public.geographies;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.geography_boundary TO anon, authenticated, service_role;
COMMENT ON VIEW public.geography_boundary IS
  'Temporary compatibility view for the pre-consolidation application. Remove after the production app has moved to public.geographies.';

DO $rebind_geography_functions$
DECLARE r record; v_definition text; v_owner text; a record; v_grantee text;
BEGIN
  FOR r IN SELECT * FROM _geographies_function_definitions ORDER BY CASE WHEN proname='upsert_geography' THEN 0 ELSE 1 END, pronargs DESC, signature LOOP
    v_definition := replace(r.definition, 'public.geography_boundary', 'public.geographies');
    v_definition := replace(v_definition, 'public.geography_unit', 'public.geographies');

    -- Replace longer aliases first so, for example, gg.* is not partially matched as g.*.
    v_definition := replace(v_definition, 'gg.geography_type', 'gg.type');
    v_definition := replace(v_definition, 'child.geography_type', 'child.type');
    v_definition := replace(v_definition, 'parent.geography_type', 'parent.type');
    v_definition := replace(v_definition, 'geo.geography_type', 'geo.type as geography_type');
    v_definition := replace(v_definition, 'g.geography_type', 'g.type');
    v_definition := replace(v_definition, 'child.boundary_category', 'child.category');
    v_definition := replace(v_definition, 'g.boundary_category', 'g.category');

    v_definition := replace(v_definition, 'gg.osm_type', '(case when gg.source = ''openstreetmap'' then gg.source_type else null end)');
    v_definition := replace(v_definition, 'child.osm_type', '(case when child.source = ''openstreetmap'' then child.source_type else null end)');
    v_definition := replace(v_definition, 'parent.osm_type', '(case when parent.source = ''openstreetmap'' then parent.source_type else null end)');
    v_definition := replace(v_definition, 'g.osm_type', '(case when g.source = ''openstreetmap'' then g.source_type else null end)');

    v_definition := replace(v_definition, 'gg.osm_id', '(case when gg.source = ''openstreetmap'' and gg.source_id ~ ''^[0-9]+$'' then gg.source_id::bigint else null end)');
    v_definition := replace(v_definition, 'child.osm_id', '(case when child.source = ''openstreetmap'' and child.source_id ~ ''^[0-9]+$'' then child.source_id::bigint else null end)');
    v_definition := replace(v_definition, 'parent.osm_id', '(case when parent.source = ''openstreetmap'' and parent.source_id ~ ''^[0-9]+$'' then parent.source_id::bigint else null end)');
    v_definition := replace(v_definition, 'g.osm_id', '(case when g.source = ''openstreetmap'' and g.source_id ~ ''^[0-9]+$'' then g.source_id::bigint else null end)');

    v_definition := replace(v_definition, 'select id, geography_type, country_code' || chr(10) || '  from public.geographies' || chr(10) || '  where p_geography_id', 'select selected.id, selected.type as geography_type, selected.country_code' || chr(10) || '  from public.geographies selected' || chr(10) || '  where p_geography_id');
    v_definition := replace(v_definition, 'and geography_type=', 'and type=');
    v_definition := replace(v_definition, 'and boundary_category=', 'and category=');

    EXECUTE v_definition;

    IF r.returns_legacy_view THEN
      v_owner := pg_get_userbyid(r.owner_oid);
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I', r.signature, v_owner);
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', r.signature);
      IF r.acl IS NOT NULL THEN
        FOR a IN
          SELECT x.grantee, x.privilege_type, x.is_grantable, roles.rolname
          FROM aclexplode(r.acl) x LEFT JOIN pg_roles roles ON roles.oid=x.grantee
          WHERE x.grantee <> r.owner_oid AND x.privilege_type='EXECUTE'
        LOOP
          v_grantee := CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE quote_ident(a.rolname) END;
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s%s',
            r.signature, v_grantee,
            CASE WHEN a.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
        END LOOP;
      END IF;
    END IF;
  END LOOP;
END;
$rebind_geography_functions$;

COMMENT ON TABLE public.geographies IS
  'Canonical geography records using type/category and provider-neutral source/source_type/source_id identity.';

DO $postflight$
DECLARE v_before record; v_after record; v_relkind "char"; v_stale_functions integer;
BEGIN
  SELECT * INTO v_before FROM _geographies_migration_baseline;
  SELECT
    count(*)::bigint AS row_count,
    count(*) FILTER (WHERE geom IS NOT NULL)::bigint AS geometry_count,
    count(*) FILTER (WHERE source_id IS NOT NULL)::bigint AS source_identity_count,
    (SELECT count(*) FROM pg_constraint WHERE contype='f' AND confrelid='public.geographies'::regclass)::bigint AS inbound_fk_count
  INTO v_after FROM public.geographies;

  IF v_after.row_count <> v_before.row_count
     OR v_after.geometry_count <> v_before.geometry_count
     OR v_after.source_identity_count <> v_before.source_identity_count
     OR v_after.inbound_fk_count <> v_before.inbound_fk_count THEN
    RAISE EXCEPTION 'Geography postflight mismatch: before %, after %', v_before, v_after;
  END IF;

  SELECT c.relkind INTO v_relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='geographies';
  IF v_relkind IS DISTINCT FROM 'r' THEN RAISE EXCEPTION 'public.geographies is not the physical table after cutover'; END IF;

  IF to_regclass('public.geography_unit') IS NOT NULL THEN
    RAISE EXCEPTION 'The obsolete geography_unit compatibility view remains after cutover';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='geography_boundary' AND c.relkind='v'
  ) THEN
    RAISE EXCEPTION 'The temporary geography_boundary compatibility view was not created';
  END IF;

  SELECT count(*) INTO v_stale_functions
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prokind='f'
    AND (
      p.prosrc LIKE '%public.geography_boundary%' OR p.prosrc LIKE '%public.geography_unit%'
      OR p.prosrc LIKE '%g.geography_type%' OR p.prosrc LIKE '%geo.geography_type%'
      OR p.prosrc LIKE '%gg.geography_type%' OR p.prosrc LIKE '%child.geography_type%'
      OR p.prosrc LIKE '%parent.geography_type%' OR p.prosrc LIKE '%g.boundary_category%'
      OR p.prosrc LIKE '%child.boundary_category%' OR p.prosrc LIKE '%g.osm_type%'
      OR p.prosrc LIKE '%g.osm_id%' OR p.prosrc LIKE '%gg.osm_type%' OR p.prosrc LIKE '%gg.osm_id%'
    );
  IF v_stale_functions > 0 THEN
    RAISE EXCEPTION '% geography functions still reference legacy relation/column names', v_stale_functions;
  END IF;
END;
$postflight$;

-- Rebind the GeoJSON export RPC to the canonical geography columns.
-- Keep the legacy tile aliases in the payload for the existing MapTiler pipeline.
CREATE OR REPLACE FUNCTION public.export_geographies_geojson(
  p_after_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 250
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH batch AS MATERIALIZED (
    SELECT
      g.id,
      g.geom,
      g.name,
      g.official_name,
      g.other_names,
      g.parent_id,
      g.type,
      g.category,
      g.source,
      g.source_type,
      g.source_id,
      g.code,
      g.admin_level,
      g.status
    FROM public.geographies AS g
    WHERE g.geom IS NOT NULL
      AND (p_after_id IS NULL OR g.id > p_after_id)
    ORDER BY g.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 250), 1), 500)
  ),
  features AS (
    SELECT
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'type', 'Feature',
            'id', b.id::text,
            'geometry', ST_AsGeoJSON(ST_Force2D(b.geom), 6)::jsonb,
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
              'code', b.code,
              'admin_level', b.admin_level,
              'status', b.status,
              -- Compatibility aliases consumed by the existing tileset.
              'geography_type', b.type,
              'boundary_category', b.category,
              'osm_type', CASE WHEN b.source = 'openstreetmap' THEN b.source_type ELSE NULL END,
              'osm_id', CASE
                WHEN b.source = 'openstreetmap' AND b.source_id ~ '^[0-9]+$'
                THEN b.source_id::bigint
                ELSE NULL
              END
            )
          )
          ORDER BY b.id
        ),
        '[]'::jsonb
      ) AS items,
      COUNT(*) AS batch_count,
      (SELECT b2.id::text FROM batch AS b2 ORDER BY b2.id DESC LIMIT 1) AS next_after_id
    FROM batch AS b
  )
  SELECT jsonb_build_object(
    'type', 'FeatureCollection',
    'features', features.items,
    'next_after_id', features.next_after_id,
    'has_more', features.batch_count = LEAST(GREATEST(COALESCE(p_limit, 250), 1), 500)
  )
  FROM features;
$$;

REVOKE ALL ON FUNCTION public.export_geographies_geojson(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.export_geographies_geojson(uuid, integer) FROM anon;
REVOKE ALL ON FUNCTION public.export_geographies_geojson(uuid, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.export_geographies_geojson(uuid, integer) TO service_role;

COMMENT ON FUNCTION public.export_geographies_geojson(uuid, integer) IS
  'Keyset-paginated GeoJSON export using canonical geography fields; legacy tile aliases are included for MapTiler compatibility.';

NOTIFY pgrst, 'reload schema';
