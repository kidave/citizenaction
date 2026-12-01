-- Populate the canonical geography code without changing provider identity.
-- source_id remains the external provider's stable identifier:
--   OSM: relation ID; DataMeet: original source/dataset ID.
-- code stores the domain code:
--   states/districts: LGD code; constituencies: constituency number.

BEGIN;

-- Preflight the state crosswalk against the exact 36 OSM state/UT rows.
DO $preflight$
DECLARE v_states integer;
BEGIN
  SELECT count(*) INTO v_states
  FROM public.geographies
  WHERE source = 'openstreetmap' AND type = 'state' AND country_code = 'IN';
  IF v_states <> 36 THEN
    RAISE EXCEPTION 'Expected 36 OSM states/UTs, found %; refusing state-code backfill', v_states;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.geographies
    WHERE source = 'datameet'
      AND type IN ('assembly_constituency', 'parliamentary_constituency')
      AND (
        nullif(metadata->>'constituency_number', '') IS NULL
        OR metadata->>'constituency_number' !~ '^[0-9]+$'
      )
  ) THEN
    RAISE EXCEPTION 'A DataMeet constituency is missing a numeric constituency_number';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.geographies
    WHERE source = 'openstreetmap'
      AND type = 'district'
      AND nullif(metadata->>'lgd_code', '') IS NOT NULL
      AND metadata->>'lgd_code' !~ '^[0-9]+$'
  ) THEN
    RAISE EXCEPTION 'An OSM district has a non-numeric metadata.lgd_code';
  END IF;
END;
$preflight$;

-- LGD state codes transcribed from the uploaded Local Government Directory
-- workbook. Names are the canonical OSM geography names, matched explicitly.
WITH state_codes(name, code) AS (
  VALUES
    ('Andaman and Nicobar Islands', '35'),
    ('Andhra Pradesh', '28'),
    ('Arunachal Pradesh', '12'),
    ('Assam', '18'),
    ('Bihar', '10'),
    ('Chandigarh', '4'),
    ('Chhattisgarh', '22'),
    ('Dadra and Nagar Haveli and Daman and Diu', '38'),
    ('Delhi', '7'),
    ('Goa', '30'),
    ('Gujarat', '24'),
    ('Haryana', '6'),
    ('Himachal Pradesh', '2'),
    ('Jammu and Kashmir', '1'),
    ('Jharkhand', '20'),
    ('Karnataka', '29'),
    ('Kerala', '32'),
    ('Ladakh', '37'),
    ('Lakshadweep', '31'),
    ('Madhya Pradesh', '23'),
    ('Maharashtra', '27'),
    ('Manipur', '14'),
    ('Meghalaya', '17'),
    ('Mizoram', '15'),
    ('Nagaland', '13'),
    ('Odisha', '21'),
    ('Puducherry', '34'),
    ('Punjab', '3'),
    ('Rajasthan', '8'),
    ('Sikkim', '11'),
    ('Tamil Nadu', '33'),
    ('Telangana', '36'),
    ('Tripura', '16'),
    ('Uttarakhand', '5'),
    ('Uttar Pradesh', '9'),
    ('West Bengal', '19')
)
UPDATE public.geographies AS g
SET code = s.code,
    updated_at = now()
FROM state_codes AS s
WHERE g.source = 'openstreetmap'
  AND g.type = 'state'
  AND g.country_code = 'IN'
  AND lower(g.name) = lower(s.name)
  AND g.code IS NULL;

-- Only assign district LGD codes explicitly present in OSM metadata.
-- The other 674 districts remain NULL until an authoritative LGD crosswalk
-- is reconciled; names are not used to guess codes.
UPDATE public.geographies
SET code = metadata->>'lgd_code',
    updated_at = now()
WHERE source = 'openstreetmap'
  AND type = 'district'
  AND code IS NULL
  AND nullif(metadata->>'lgd_code', '') ~ '^[0-9]+$';

-- DataMeet constituency_number is the constituency's domain code.
-- Keep source_id unchanged (including composite AC IDs) and retain all
-- source metadata, including vintage and historical state_code.
UPDATE public.geographies
SET code = metadata->>'constituency_number',
    updated_at = now()
WHERE source = 'datameet'
  AND type IN ('assembly_constituency', 'parliamentary_constituency')
  AND code IS NULL
  AND nullif(metadata->>'constituency_number', '') ~ '^[0-9]+$';

-- A constituency number is scoped by its current canonical parent. Historical
-- DataMeet source state_code is included for legacy split/merged state datasets
-- (e.g. the two former DNH/DD parliamentary seats now under one UT parent).
-- Non-political geography codes are scoped by country, type and parent.
DROP INDEX IF EXISTS public.geographies_code_country_type_uidx;
CREATE UNIQUE INDEX geographies_code_country_type_parent_uidx
  ON public.geographies (
    country_code,
    type,
    coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    (CASE
      WHEN type IN ('assembly_constituency', 'parliamentary_constituency')
        THEN coalesce(metadata->>'state_code', '')
      ELSE ''
    END),
    code
  )
  WHERE code IS NOT NULL AND btrim(code) <> '';

-- Import DataMeet political boundaries with canonical constituency codes and
-- resolve parent_id from current state geometry, not the provider's historical
-- state_code. The provider state_code remains untouched in metadata.
CREATE OR REPLACE FUNCTION public.import_political_geographies(p_features jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, extensions
AS $function$
DECLARE
  feature jsonb;
  p jsonb;
  geom_json jsonb;
  v_count integer := 0;
  v_source_id text;
  v_source_kind text;
  v_source_type text;
  v_state_code text;
  v_constituency_number text;
  v_type text;
  v_name text;
  v_geom geometry(MultiPolygon, 4326);
  v_center geometry(Point, 4326);
  v_center_json jsonb;
  v_existing_id uuid;
  v_existing_parent_id uuid;
  v_parent_id uuid;
  v_parent_count integer;
BEGIN
  FOR feature IN
    SELECT value FROM jsonb_array_elements(coalesce(p_features, '[]'::jsonb))
  LOOP
    p := coalesce(feature->'properties', '{}'::jsonb);
    geom_json := feature->'geometry';
    v_source_id := nullif(p->>'source_id', '');
    v_source_kind := coalesce(nullif(p->>'source_kind', ''), nullif(p->>'source_type', ''));
    v_state_code := nullif(p->>'state_code', '');
    v_constituency_number := nullif(p->>'constituency_number', '');
    v_type := coalesce(nullif(p->>'type', ''), nullif(p->>'geography_type', ''));
    v_name := nullif(p->>'name', '');

    v_source_type := coalesce(
      nullif(p->>'source_type', ''),
      CASE
        WHEN v_type = 'parliamentary_constituency' THEN 'datameet_pc_2019'
        ELSE 'datameet'
      END
    );

    IF v_source_id IS NULL OR v_source_kind IS NULL OR v_source_type IS NULL
       OR v_type IS NULL
       OR v_type NOT IN ('assembly_constituency', 'parliamentary_constituency')
       OR v_name IS NULL OR geom_json IS NULL
       OR v_constituency_number IS NULL
       OR v_constituency_number !~ '^[0-9]+
    END IF;

    v_geom := ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(geom_json::text), 4326));
    IF v_geom IS NULL OR ST_IsEmpty(v_geom) THEN
      CONTINUE;
    END IF;

    v_center := ST_PointOnSurface(v_geom);
    v_center_json := ST_AsGeoJSON(v_center)::jsonb;

    -- Find an existing record by provider identity alone. state_code is
    -- provenance, not a reliable current-state key for historical datasets.
    SELECT id, parent_id
      INTO v_existing_id, v_existing_parent_id
    FROM public.geographies
    WHERE source = 'datameet'
      AND source_type = v_source_type
      AND source_id = v_source_id
    LIMIT 1;

    SELECT count(*), (array_agg(id))[1]
      INTO v_parent_count, v_parent_id
    FROM public.geographies
    WHERE source = 'openstreetmap'
      AND type = 'state'
      AND country_code = 'IN'
      AND geom IS NOT NULL
      AND ST_Covers(geom, v_center);

    IF v_parent_count <> 1 THEN
      IF v_existing_id IS NOT NULL AND v_existing_parent_id IS NOT NULL THEN
        -- Preserve the established parent when source geometry falls on a
        -- state boundary or current state coverage is incomplete.
        v_parent_id := v_existing_parent_id;
      ELSE
        RAISE EXCEPTION
          'Could not resolve exactly one current state parent for DataMeet geography % (source_id %, candidates %)',
          v_name, v_source_id, v_parent_count;
      END IF;
    END IF;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.geographies
      SET name = v_name,
          official_name = v_name,
          type = v_type,
          country_code = 'IN',
          parent_id = v_parent_id,
          source_type = v_source_type,
          source_id = v_source_id,
          source_url = p->>'source_url',
          code = v_constituency_number,
          metadata = jsonb_build_object(
            'source', 'datameet',
            'source_kind', v_source_kind,
            'source_id', v_source_id,
            'vintage', p->>'vintage',
            'state_name', p->>'state_name',
            'state_code', v_state_code,
            'constituency_number', v_constituency_number,
            'category', p->>'category',
            'wikidata_qid', p->>'wikidata_qid'
          ),
          geom = v_geom,
          center = v_center_json,
          category = 'political',
          updated_at = now()
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.geographies (
        name, official_name, slug, type, category, country_code,
        parent_id, source_type, source_id, code, admin_level, source, source_url,
        metadata, geom, center
      )
      VALUES (
        v_name, v_name, null, v_type, 'political', 'IN',
        v_parent_id, v_source_type, v_source_id, v_constituency_number,
        null, 'datameet', p->>'source_url',
        jsonb_build_object(
          'source', 'datameet',
          'source_kind', v_source_kind,
          'source_id', v_source_id,
          'vintage', p->>'vintage',
          'state_name', p->>'state_name',
          'state_code', v_state_code,
          'constituency_number', v_constituency_number,
          'category', p->>'category',
          'wikidata_qid', p->>'wikidata_qid'
        ),
        v_geom,
        v_center_json
      );
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

-- Postflight assertions make the migration fail atomically on partial mapping.
DO $postflight$
DECLARE
  v_state_codes integer;
  v_district_codes integer;
  v_constituency_codes integer;
  v_total_codes integer;
BEGIN
  SELECT count(*) INTO v_state_codes
  FROM public.geographies
  WHERE source='openstreetmap' AND type='state' AND country_code='IN' AND code IS NOT NULL;

  SELECT count(*) INTO v_district_codes
  FROM public.geographies
  WHERE source='openstreetmap' AND type='district' AND code IS NOT NULL;

  SELECT count(*) INTO v_constituency_codes
  FROM public.geographies
  WHERE source='datameet'
    AND type IN ('assembly_constituency','parliamentary_constituency')
    AND code IS NOT NULL;

  SELECT count(*) INTO v_total_codes
  FROM public.geographies WHERE code IS NOT NULL;

  IF v_state_codes <> 36 THEN
    RAISE EXCEPTION 'Expected 36 coded OSM states/UTs, found %', v_state_codes;
  END IF;
  IF v_district_codes <> 126 THEN
    RAISE EXCEPTION 'Expected 126 OSM districts with explicit LGD codes, found %', v_district_codes;
  END IF;
  IF v_constituency_codes <> 4638 THEN
    RAISE EXCEPTION 'Expected 4,638 coded DataMeet constituencies, found %', v_constituency_codes;
  END IF;
  IF v_total_codes <> 4800 THEN
    RAISE EXCEPTION 'Expected 4,800 total assigned geography codes, found %', v_total_codes;
  END IF;
END;
$postflight$;

COMMENT ON INDEX public.geographies_code_country_type_parent_uidx IS
  'Canonical code uniqueness scoped to parent geography; political codes additionally retain provider state_code provenance for legacy split/merged states.';

COMMIT;

NOTIFY pgrst, 'reload schema';
 THEN
      CONTINUE;
    END IF;

    v_geom := ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(geom_json::text), 4326));
    IF v_geom IS NULL OR ST_IsEmpty(v_geom) THEN
      CONTINUE;
    END IF;

    v_center := ST_PointOnSurface(v_geom);
    v_center_json := ST_AsGeoJSON(v_center)::jsonb;

    -- Find an existing record by provider identity alone. state_code is
    -- provenance, not a reliable current-state key for historical datasets.
    SELECT id, parent_id
      INTO v_existing_id, v_existing_parent_id
    FROM public.geographies
    WHERE source = 'datameet'
      AND source_type = v_source_type
      AND source_id = v_source_id
    LIMIT 1;

    SELECT count(*), (array_agg(id))[1]
      INTO v_parent_count, v_parent_id
    FROM public.geographies
    WHERE source = 'openstreetmap'
      AND type = 'state'
      AND country_code = 'IN'
      AND geom IS NOT NULL
      AND ST_Covers(geom, v_center);

    IF v_parent_count <> 1 THEN
      IF v_existing_id IS NOT NULL AND v_existing_parent_id IS NOT NULL THEN
        -- Preserve the established parent when source geometry falls on a
        -- state boundary or current state coverage is incomplete.
        v_parent_id := v_existing_parent_id;
      ELSE
        RAISE EXCEPTION
          'Could not resolve exactly one current state parent for DataMeet geography % (source_id %, candidates %)',
          v_name, v_source_id, v_parent_count;
      END IF;
    END IF;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.geographies
      SET name = v_name,
          official_name = v_name,
          type = v_type,
          country_code = 'IN',
          parent_id = v_parent_id,
          source_type = v_source_type,
          source_id = v_source_id,
          source_url = p->>'source_url',
          code = v_constituency_number,
          metadata = jsonb_build_object(
            'source', 'datameet',
            'source_kind', v_source_kind,
            'source_id', v_source_id,
            'vintage', p->>'vintage',
            'state_name', p->>'state_name',
            'state_code', v_state_code,
            'constituency_number', v_constituency_number,
            'category', p->>'category',
            'wikidata_qid', p->>'wikidata_qid'
          ),
          geom = v_geom,
          center = v_center_json,
          category = 'political',
          updated_at = now()
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.geographies (
        name, official_name, slug, type, category, country_code,
        parent_id, source_type, source_id, code, admin_level, source, source_url,
        metadata, geom, center
      )
      VALUES (
        v_name, v_name, null, v_type, 'political', 'IN',
        v_parent_id, v_source_type, v_source_id, v_constituency_number,
        null, 'datameet', p->>'source_url',
        jsonb_build_object(
          'source', 'datameet',
          'source_kind', v_source_kind,
          'source_id', v_source_id,
          'vintage', p->>'vintage',
          'state_name', p->>'state_name',
          'state_code', v_state_code,
          'constituency_number', v_constituency_number,
          'category', p->>'category',
          'wikidata_qid', p->>'wikidata_qid'
        ),
        v_geom,
        v_center_json
      );
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

-- Postflight assertions make the migration fail atomically on partial mapping.
DO $postflight$
DECLARE
  v_state_codes integer;
  v_district_codes integer;
  v_constituency_codes integer;
  v_total_codes integer;
BEGIN
  SELECT count(*) INTO v_state_codes
  FROM public.geographies
  WHERE source='openstreetmap' AND type='state' AND country_code='IN' AND code IS NOT NULL;

  SELECT count(*) INTO v_district_codes
  FROM public.geographies
  WHERE source='openstreetmap' AND type='district' AND code IS NOT NULL;

  SELECT count(*) INTO v_constituency_codes
  FROM public.geographies
  WHERE source='datameet'
    AND type IN ('assembly_constituency','parliamentary_constituency')
    AND code IS NOT NULL;

  SELECT count(*) INTO v_total_codes
  FROM public.geographies WHERE code IS NOT NULL;

  IF v_state_codes <> 36 THEN
    RAISE EXCEPTION 'Expected 36 coded OSM states/UTs, found %', v_state_codes;
  END IF;
  IF v_district_codes <> 126 THEN
    RAISE EXCEPTION 'Expected 126 OSM districts with explicit LGD codes, found %', v_district_codes;
  END IF;
  IF v_constituency_codes <> 4638 THEN
    RAISE EXCEPTION 'Expected 4,638 coded DataMeet constituencies, found %', v_constituency_codes;
  END IF;
  IF v_total_codes <> 4800 THEN
    RAISE EXCEPTION 'Expected 4,800 total assigned geography codes, found %', v_total_codes;
  END IF;
END;
$postflight$;

COMMENT ON INDEX public.geographies_code_country_type_parent_uidx IS
  'Canonical code uniqueness scoped to parent geography; political codes additionally retain provider state_code provenance for legacy split/merged states.';

COMMIT;

NOTIFY pgrst, 'reload schema';
 THEN
      CONTINUE;
    END IF;

    v_geom := ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(geom_json::text), 4326));
    IF v_geom IS NULL OR ST_IsEmpty(v_geom) THEN
      CONTINUE;
    END IF;

    v_center := ST_PointOnSurface(v_geom);
    v_center_json := ST_AsGeoJSON(v_center)::jsonb;

    -- Find an existing record by provider identity alone. state_code is
    -- provenance, not a reliable current-state key for historical datasets.
    SELECT id, parent_id
      INTO v_existing_id, v_existing_parent_id
    FROM public.geographies
    WHERE source = 'datameet'
      AND source_type = v_source_type
      AND source_id = v_source_id
    LIMIT 1;

    SELECT count(*), (array_agg(id))[1]
      INTO v_parent_count, v_parent_id
    FROM public.geographies
    WHERE source = 'openstreetmap'
      AND type = 'state'
      AND country_code = 'IN'
      AND geom IS NOT NULL
      AND ST_Covers(geom, v_center);

    IF v_parent_count <> 1 THEN
      IF v_existing_id IS NOT NULL AND v_existing_parent_id IS NOT NULL THEN
        -- Preserve the established parent when source geometry falls on a
        -- state boundary or current state coverage is incomplete.
        v_parent_id := v_existing_parent_id;
      ELSE
        RAISE EXCEPTION
          'Could not resolve exactly one current state parent for DataMeet geography % (source_id %, candidates %)',
          v_name, v_source_id, v_parent_count;
      END IF;
    END IF;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.geographies
      SET name = v_name,
          official_name = v_name,
          type = v_type,
          country_code = 'IN',
          parent_id = v_parent_id,
          source_type = v_source_type,
          source_id = v_source_id,
          source_url = p->>'source_url',
          code = v_constituency_number,
          metadata = jsonb_build_object(
            'source', 'datameet',
            'source_kind', v_source_kind,
            'source_id', v_source_id,
            'vintage', p->>'vintage',
            'state_name', p->>'state_name',
            'state_code', v_state_code,
            'constituency_number', v_constituency_number,
            'category', p->>'category',
            'wikidata_qid', p->>'wikidata_qid'
          ),
          geom = v_geom,
          center = v_center_json,
          category = 'political',
          updated_at = now()
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.geographies (
        name, official_name, slug, type, category, country_code,
        parent_id, source_type, source_id, code, admin_level, source, source_url,
        metadata, geom, center
      )
      VALUES (
        v_name, v_name, null, v_type, 'political', 'IN',
        v_parent_id, v_source_type, v_source_id, v_constituency_number,
        null, 'datameet', p->>'source_url',
        jsonb_build_object(
          'source', 'datameet',
          'source_kind', v_source_kind,
          'source_id', v_source_id,
          'vintage', p->>'vintage',
          'state_name', p->>'state_name',
          'state_code', v_state_code,
          'constituency_number', v_constituency_number,
          'category', p->>'category',
          'wikidata_qid', p->>'wikidata_qid'
        ),
        v_geom,
        v_center_json
      );
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

-- Postflight assertions make the migration fail atomically on partial mapping.
DO $postflight$
DECLARE
  v_state_codes integer;
  v_district_codes integer;
  v_constituency_codes integer;
  v_total_codes integer;
BEGIN
  SELECT count(*) INTO v_state_codes
  FROM public.geographies
  WHERE source='openstreetmap' AND type='state' AND country_code='IN' AND code IS NOT NULL;

  SELECT count(*) INTO v_district_codes
  FROM public.geographies
  WHERE source='openstreetmap' AND type='district' AND code IS NOT NULL;

  SELECT count(*) INTO v_constituency_codes
  FROM public.geographies
  WHERE source='datameet'
    AND type IN ('assembly_constituency','parliamentary_constituency')
    AND code IS NOT NULL;

  SELECT count(*) INTO v_total_codes
  FROM public.geographies WHERE code IS NOT NULL;

  IF v_state_codes <> 36 THEN
    RAISE EXCEPTION 'Expected 36 coded OSM states/UTs, found %', v_state_codes;
  END IF;
  IF v_district_codes <> 126 THEN
    RAISE EXCEPTION 'Expected 126 OSM districts with explicit LGD codes, found %', v_district_codes;
  END IF;
  IF v_constituency_codes <> 4638 THEN
    RAISE EXCEPTION 'Expected 4,638 coded DataMeet constituencies, found %', v_constituency_codes;
  END IF;
  IF v_total_codes <> 4800 THEN
    RAISE EXCEPTION 'Expected 4,800 total assigned geography codes, found %', v_total_codes;
  END IF;
END;
$postflight$;

COMMENT ON INDEX public.geographies_code_country_type_parent_uidx IS
  'Canonical code uniqueness scoped to parent geography; political codes additionally retain provider state_code provenance for legacy split/merged states.';

COMMIT;

NOTIFY pgrst, 'reload schema';
 THEN
      CONTINUE;
    END IF;

    v_geom := ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(geom_json::text), 4326));
    IF v_geom IS NULL OR ST_IsEmpty(v_geom) THEN
      CONTINUE;
    END IF;

    v_center := ST_PointOnSurface(v_geom);
    v_center_json := ST_AsGeoJSON(v_center)::jsonb;

    -- Find an existing record by provider identity alone. state_code is
    -- provenance, not a reliable current-state key for historical datasets.
    SELECT id, parent_id
      INTO v_existing_id, v_existing_parent_id
    FROM public.geographies
    WHERE source = 'datameet'
      AND source_type = v_source_type
      AND source_id = v_source_id
    LIMIT 1;

    SELECT count(*), (array_agg(id))[1]
      INTO v_parent_count, v_parent_id
    FROM public.geographies
    WHERE source = 'openstreetmap'
      AND type = 'state'
      AND country_code = 'IN'
      AND geom IS NOT NULL
      AND ST_Covers(geom, v_center);

    IF v_parent_count <> 1 THEN
      IF v_existing_id IS NOT NULL AND v_existing_parent_id IS NOT NULL THEN
        -- Preserve the established parent when source geometry falls on a
        -- state boundary or current state coverage is incomplete.
        v_parent_id := v_existing_parent_id;
      ELSE
        RAISE EXCEPTION
          'Could not resolve exactly one current state parent for DataMeet geography % (source_id %, candidates %)',
          v_name, v_source_id, v_parent_count;
      END IF;
    END IF;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.geographies
      SET name = v_name,
          official_name = v_name,
          type = v_type,
          country_code = 'IN',
          parent_id = v_parent_id,
          source_type = v_source_type,
          source_id = v_source_id,
          source_url = p->>'source_url',
          code = v_constituency_number,
          metadata = jsonb_build_object(
            'source', 'datameet',
            'source_kind', v_source_kind,
            'source_id', v_source_id,
            'vintage', p->>'vintage',
            'state_name', p->>'state_name',
            'state_code', v_state_code,
            'constituency_number', v_constituency_number,
            'category', p->>'category',
            'wikidata_qid', p->>'wikidata_qid'
          ),
          geom = v_geom,
          center = v_center_json,
          category = 'political',
          updated_at = now()
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.geographies (
        name, official_name, slug, type, category, country_code,
        parent_id, source_type, source_id, code, admin_level, source, source_url,
        metadata, geom, center
      )
      VALUES (
        v_name, v_name, null, v_type, 'political', 'IN',
        v_parent_id, v_source_type, v_source_id, v_constituency_number,
        null, 'datameet', p->>'source_url',
        jsonb_build_object(
          'source', 'datameet',
          'source_kind', v_source_kind,
          'source_id', v_source_id,
          'vintage', p->>'vintage',
          'state_name', p->>'state_name',
          'state_code', v_state_code,
          'constituency_number', v_constituency_number,
          'category', p->>'category',
          'wikidata_qid', p->>'wikidata_qid'
        ),
        v_geom,
        v_center_json
      );
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

-- Postflight assertions make the migration fail atomically on partial mapping.
DO $postflight$
DECLARE
  v_state_codes integer;
  v_district_codes integer;
  v_constituency_codes integer;
  v_total_codes integer;
BEGIN
  SELECT count(*) INTO v_state_codes
  FROM public.geographies
  WHERE source='openstreetmap' AND type='state' AND country_code='IN' AND code IS NOT NULL;

  SELECT count(*) INTO v_district_codes
  FROM public.geographies
  WHERE source='openstreetmap' AND type='district' AND code IS NOT NULL;

  SELECT count(*) INTO v_constituency_codes
  FROM public.geographies
  WHERE source='datameet'
    AND type IN ('assembly_constituency','parliamentary_constituency')
    AND code IS NOT NULL;

  SELECT count(*) INTO v_total_codes
  FROM public.geographies WHERE code IS NOT NULL;

  IF v_state_codes <> 36 THEN
    RAISE EXCEPTION 'Expected 36 coded OSM states/UTs, found %', v_state_codes;
  END IF;
  IF v_district_codes <> 126 THEN
    RAISE EXCEPTION 'Expected 126 OSM districts with explicit LGD codes, found %', v_district_codes;
  END IF;
  IF v_constituency_codes <> 4638 THEN
    RAISE EXCEPTION 'Expected 4,638 coded DataMeet constituencies, found %', v_constituency_codes;
  END IF;
  IF v_total_codes <> 4800 THEN
    RAISE EXCEPTION 'Expected 4,800 total assigned geography codes, found %', v_total_codes;
  END IF;
END;
$postflight$;

COMMENT ON INDEX public.geographies_code_country_type_parent_uidx IS
  'Canonical code uniqueness scoped to parent geography; political codes additionally retain provider state_code provenance for legacy split/merged states.';

COMMIT;

NOTIFY pgrst, 'reload schema';
