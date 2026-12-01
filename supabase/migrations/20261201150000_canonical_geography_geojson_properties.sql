-- Export the canonical geography schema to GeoJSON.
-- GeoJSON's top-level "geometry" represents public.geographies.geom.
-- Internal audit user IDs and country_code are intentionally not exported.
-- No legacy aliases (geography_type, boundary_category, osm_type, osm_id) are emitted.

CREATE OR REPLACE FUNCTION public.export_geographies_geojson(
  p_after_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 250
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
  WITH batch AS MATERIALIZED (
    SELECT
      g.id,
      g.geom,
      g.name,
      g.official_name,
      g.slug,
      g.parent_id,
      g.type,
      g.category,
      g.source,
      g.source_type,
      g.source_id,
      g.code,
      g.admin_level,
      g.source_url,
      g.metadata,
      g.center,
      g.other_names,
      g.status,
      g.created_at,
      g.updated_at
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
              'slug', b.slug,
              'type', b.type,
              'category', b.category,
              'parent_id', b.parent_id::text,
              'admin_level', b.admin_level,
              'source', b.source,
              'source_type', b.source_type,
              'source_id', b.source_id,
              'code', b.code,
              'source_url', b.source_url,
              'metadata', b.metadata,
              'center', b.center,
              'other_names', b.other_names,
              'status', b.status,
              'created_at', b.created_at,
              'updated_at', b.updated_at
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
  'Keyset-paginated GeoJSON export using public.geographies column names; geom is represented by GeoJSON geometry and legacy aliases are omitted.';

NOTIFY pgrst, 'reload schema';
