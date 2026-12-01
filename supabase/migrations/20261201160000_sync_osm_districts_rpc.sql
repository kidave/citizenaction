-- Incrementally reconcile discovered OSM district relations into public.geographies.
-- Identity is provider-neutral: source + source_type + source_id.
-- Existing LGD codes are never overwritten by an OSM tag.

CREATE OR REPLACE FUNCTION public.sync_osm_districts(p_features jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions
AS $$
DECLARE
  feature jsonb;
  properties jsonb;
  raw_geometry jsonb;
  raw_center jsonb;
  incoming_metadata jsonb;
  incoming_code text;
  source_id_value text;
  state_source_id_value text;
  parent_value uuid;
  parent_matches integer;
  geometry_value geometry(MultiPolygon, 4326);
  center_value jsonb;
  existing_row public.geographies%ROWTYPE;
  inserted_count integer := 0;
  updated_count integer := 0;
  unchanged_count integer := 0;
  seen_ids text[] := ARRAY[]::text[];
  geometry_changed boolean;
  fields_changed boolean;
BEGIN
  IF p_features IS NULL OR jsonb_typeof(p_features) <> 'array' THEN
    RAISE EXCEPTION 'p_features must be a JSON array' USING ERRCODE = '22023';
  END IF;

  FOR feature IN SELECT value FROM jsonb_array_elements(p_features)
  LOOP
    properties := coalesce(feature->'properties', '{}'::jsonb);
    raw_geometry := feature->'geometry';
    raw_center := properties->'center';
    source_id_value := nullif(btrim(properties->>'source_id'), '');
    state_source_id_value := nullif(btrim(properties->>'state_source_id'), '');
    incoming_code := nullif(btrim(properties->>'code'), '');
    incoming_metadata := coalesce(properties->'metadata', '{}'::jsonb);

    IF properties->>'source' IS DISTINCT FROM 'openstreetmap'
       OR properties->>'source_type' IS DISTINCT FROM 'relation'
       OR source_id_value IS NULL
       OR source_id_value !~ '^[0-9]+$'
       OR state_source_id_value IS NULL
       OR state_source_id_value !~ '^[0-9]+$'
       OR properties->>'name' IS NULL
       OR coalesce(properties->>'admin_level', '') <> '5'
       OR raw_geometry IS NULL
       OR jsonb_typeof(incoming_metadata) <> 'object' THEN
      RAISE EXCEPTION 'Invalid OSM district feature properties: %', properties
        USING ERRCODE = '22023';
    END IF;

    IF source_id_value = ANY(seen_ids) THEN
      RAISE EXCEPTION 'Duplicate OSM district source_id in batch: %', source_id_value
        USING ERRCODE = '23505';
    END IF;
    seen_ids := array_append(seen_ids, source_id_value);

    IF incoming_code IS NOT NULL AND incoming_code !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'OSM district % has a non-numeric LGD code: %', source_id_value, incoming_code
        USING ERRCODE = '22023';
    END IF;

    SELECT count(*), (array_agg(id))[1]
      INTO parent_matches, parent_value
    FROM public.geographies
    WHERE source = 'openstreetmap'
      AND source_type = 'relation'
      AND source_id = state_source_id_value
      AND type = 'state';

    IF parent_matches <> 1 THEN
      RAISE EXCEPTION 'OSM state relation % resolved to % geography rows',
        state_source_id_value, parent_matches;
    END IF;

    geometry_value := ST_Multi(
      ST_SetSRID(ST_GeomFromGeoJSON(raw_geometry::text), 4326)
    );
    IF geometry_value IS NULL
       OR ST_IsEmpty(geometry_value)
       OR NOT ST_IsValid(geometry_value)
       OR ST_GeometryType(geometry_value) <> 'ST_MultiPolygon' THEN
      RAISE EXCEPTION 'OSM district % has invalid or non-polygon geometry', source_id_value;
    END IF;

    IF raw_center IS NOT NULL
       AND raw_center ? 'lat'
       AND raw_center ? 'lon'
       AND (raw_center->>'lat') ~ '^-?[0-9]+(\.[0-9]+)?$'
       AND (raw_center->>'lon') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      center_value := jsonb_build_object(
        'type', 'Point',
        'coordinates', jsonb_build_array((raw_center->>'lon')::numeric, (raw_center->>'lat')::numeric)
      );
    ELSE
      center_value := NULL;
    END IF;

    SELECT * INTO existing_row
    FROM public.geographies
    WHERE source = 'openstreetmap'
      AND source_type = 'relation'
      AND source_id = source_id_value
    FOR UPDATE;

    IF FOUND THEN
      IF existing_row.type <> 'district' THEN
        RAISE EXCEPTION 'OSM relation % already belongs to geography type %',
          source_id_value, existing_row.type;
      END IF;
      IF existing_row.code IS NOT NULL
         AND incoming_code IS NOT NULL
         AND existing_row.code <> incoming_code THEN
        RAISE EXCEPTION 'LGD code conflict for OSM relation %: stored %, incoming %',
          source_id_value, existing_row.code, incoming_code;
      END IF;

      geometry_changed := existing_row.geom IS NULL
        OR NOT ST_Equals(existing_row.geom, geometry_value);
      fields_changed :=
        existing_row.name IS DISTINCT FROM properties->>'name'
        OR (nullif(properties->>'official_name', '') IS NOT NULL
            AND existing_row.official_name IS DISTINCT FROM nullif(properties->>'official_name', ''))
        OR existing_row.parent_id IS DISTINCT FROM parent_value
        OR existing_row.admin_level IS DISTINCT FROM 5
        OR existing_row.source_url IS DISTINCT FROM nullif(properties->>'source_url', '')
        OR (center_value IS NOT NULL AND existing_row.center IS DISTINCT FROM center_value)
        OR (existing_row.code IS NULL AND incoming_code IS NOT NULL)
        OR existing_row.metadata IS DISTINCT FROM ((coalesce(existing_row.metadata, '{}'::jsonb) - 'lgd_code') || (incoming_metadata - 'lgd_code'));

      IF geometry_changed OR fields_changed THEN
        UPDATE public.geographies
        SET
          name = properties->>'name',
          official_name = coalesce(nullif(properties->>'official_name', ''), official_name),
          parent_id = parent_value,
          admin_level = 5,
          source_url = nullif(properties->>'source_url', ''),
          center = coalesce(center_value, center),
          code = coalesce(code, incoming_code),
          metadata = (coalesce(metadata, '{}'::jsonb) - 'lgd_code') || (incoming_metadata - 'lgd_code'),
          geom = CASE WHEN geometry_changed THEN geometry_value ELSE geom END,
          updated_at = now()
        WHERE id = existing_row.id;
        updated_count := updated_count + 1;
      ELSE
        unchanged_count := unchanged_count + 1;
      END IF;
    ELSE
      INSERT INTO public.geographies (
        name, official_name, type, category, country_code, parent_id,
        admin_level, source, source_type, source_id, code, source_url,
        metadata, center, geom, status
      ) VALUES (
        properties->>'name',
        nullif(properties->>'official_name', ''),
        'district',
        'administrative',
        'IN',
        parent_value,
        5,
        'openstreetmap',
        'relation',
        source_id_value,
        incoming_code,
        nullif(properties->>'source_url', ''),
        incoming_metadata - 'lgd_code',
        center_value,
        geometry_value,
        'active'
      );
      inserted_count := inserted_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'received', cardinality(seen_ids),
    'inserted', inserted_count,
    'updated', updated_count,
    'unchanged', unchanged_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_osm_districts(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_osm_districts(jsonb) TO service_role;

COMMENT ON FUNCTION public.sync_osm_districts(jsonb) IS
  'Upserts OSM admin_level=5 district relations by source/source_type/source_id; inserts new rows, updates only changed boundaries/attributes, and preserves existing non-null LGD codes.';

NOTIFY pgrst, 'reload schema';
