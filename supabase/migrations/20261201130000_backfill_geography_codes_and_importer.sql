BEGIN;

DO $preflight$
DECLARE v_states integer; v_matched integer;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE lower(name) IN (
    'andaman and nicobar islands','andhra pradesh','arunachal pradesh','assam','bihar',
    'chandigarh','chhattisgarh','dadra and nagar haveli and daman and diu','delhi','goa',
    'gujarat','haryana','himachal pradesh','jammu and kashmir','jharkhand','karnataka',
    'kerala','ladakh','lakshadweep','madhya pradesh','maharashtra','manipur','meghalaya',
    'mizoram','nagaland','odisha','puducherry','punjab','rajasthan','sikkim','tamil nadu',
    'telangana','tripura','uttarakhand','uttar pradesh','west bengal'
  )) INTO v_states,v_matched
  FROM public.geographies
  WHERE source='openstreetmap' AND type='state' AND country_code='IN';
  IF v_states<>36 OR v_matched<>36 THEN
    RAISE EXCEPTION 'Expected 36 exact OSM state crosswalk matches; found % rows and % matches',v_states,v_matched;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.geographies
    WHERE source='datameet' AND type IN ('assembly_constituency','parliamentary_constituency')
      AND (nullif(metadata->>'constituency_number','') IS NULL
        OR metadata->>'constituency_number' !~ '^[0-9]+$')
  ) THEN RAISE EXCEPTION 'DataMeet constituency number missing or non-numeric'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.geographies
    WHERE source='openstreetmap' AND type='district'
      AND nullif(metadata->>'lgd_code','') IS NOT NULL
      AND metadata->>'lgd_code' !~ '^[0-9]+$'
  ) THEN RAISE EXCEPTION 'OSM district LGD code is non-numeric'; END IF;
END;
$preflight$;

DROP INDEX IF EXISTS public.geographies_code_country_type_uidx;

WITH state_codes(name,code) AS (VALUES
 ('Andaman and Nicobar Islands','35'),('Andhra Pradesh','28'),('Arunachal Pradesh','12'),
 ('Assam','18'),('Bihar','10'),('Chandigarh','4'),('Chhattisgarh','22'),
 ('Dadra and Nagar Haveli and Daman and Diu','38'),('Delhi','7'),('Goa','30'),
 ('Gujarat','24'),('Haryana','6'),('Himachal Pradesh','2'),('Jammu and Kashmir','1'),
 ('Jharkhand','20'),('Karnataka','29'),('Kerala','32'),('Ladakh','37'),('Lakshadweep','31'),
 ('Madhya Pradesh','23'),('Maharashtra','27'),('Manipur','14'),('Meghalaya','17'),
 ('Mizoram','15'),('Nagaland','13'),('Odisha','21'),('Puducherry','34'),('Punjab','3'),
 ('Rajasthan','8'),('Sikkim','11'),('Tamil Nadu','33'),('Telangana','36'),('Tripura','16'),
 ('Uttarakhand','5'),('Uttar Pradesh','9'),('West Bengal','19')
)
UPDATE public.geographies g
SET code=s.code,updated_at=now()
FROM state_codes s
WHERE g.source='openstreetmap' AND g.type='state' AND g.country_code='IN'
  AND lower(g.name)=lower(s.name) AND g.code IS NULL;

UPDATE public.geographies
SET code=metadata->>'lgd_code',updated_at=now()
WHERE source='openstreetmap' AND type='district' AND code IS NULL
  AND nullif(metadata->>'lgd_code','') ~ '^[0-9]+$';

UPDATE public.geographies
SET code=metadata->>'constituency_number',updated_at=now()
WHERE source='datameet'
  AND type IN ('assembly_constituency','parliamentary_constituency')
  AND code IS NULL
  AND nullif(metadata->>'constituency_number','') ~ '^[0-9]+$';

DROP INDEX IF EXISTS public.geographies_code_country_type_parent_uidx;
CREATE UNIQUE INDEX geographies_code_country_type_parent_uidx
ON public.geographies (
 country_code,type,
 coalesce(parent_id,'00000000-0000-0000-0000-000000000000'::uuid),
 (CASE WHEN type IN ('assembly_constituency','parliamentary_constituency')
   THEN coalesce(metadata->>'state_code','') ELSE '' END),
 code
)
WHERE code IS NOT NULL AND btrim(code)<>'';

CREATE OR REPLACE FUNCTION public.import_political_geographies(p_features jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, extensions
AS $function$
DECLARE
 feature jsonb; p jsonb; geom_json jsonb; v_count integer:=0;
 v_source_id text; v_source_kind text; v_source_type text; v_state_code text;
 v_constituency_number text; v_type text; v_name text;
 v_geom geometry(MultiPolygon,4326); v_center_geom geometry(Point,4326); v_center jsonb;
 v_existing_id uuid; v_existing_parent_id uuid; v_parent_id uuid; v_parent_count integer;
BEGIN
 FOR feature IN SELECT value FROM jsonb_array_elements(coalesce(p_features,'[]'::jsonb))
 LOOP
  p:=coalesce(feature->'properties','{}'::jsonb); geom_json:=feature->'geometry';
  v_source_id:=nullif(p->>'source_id','');
  v_source_kind:=coalesce(nullif(p->>'source_kind',''),nullif(p->>'source_type',''));
  v_state_code:=nullif(p->>'state_code','');
  v_constituency_number:=nullif(p->>'constituency_number','');
  v_type:=coalesce(nullif(p->>'type',''),nullif(p->>'geography_type',''));
  v_name:=nullif(p->>'name','');
  v_source_type:=coalesce(nullif(p->>'source_type',''),
    CASE WHEN v_type='parliamentary_constituency' THEN 'datameet_pc_2019' ELSE 'datameet' END);

  IF v_source_id IS NULL OR v_source_kind IS NULL OR v_source_type IS NULL
    OR v_type IS NULL OR v_type NOT IN ('assembly_constituency','parliamentary_constituency')
    OR v_name IS NULL OR geom_json IS NULL OR v_constituency_number IS NULL
    OR v_constituency_number !~ '^[0-9]+$' THEN CONTINUE; END IF;

  v_geom:=ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(geom_json::text),4326));
  IF v_geom IS NULL OR ST_IsEmpty(v_geom) THEN CONTINUE; END IF;
  v_center_geom:=ST_PointOnSurface(v_geom);
  v_center:=ST_AsGeoJSON(v_center_geom)::jsonb;

  SELECT id,parent_id INTO v_existing_id,v_existing_parent_id
  FROM public.geographies
  WHERE source='datameet' AND source_type=v_source_type AND source_id=v_source_id
    AND coalesce(metadata->>'state_code','')=coalesce(v_state_code,'')
  LIMIT 1;

  SELECT count(*),(array_agg(id))[1] INTO v_parent_count,v_parent_id
  FROM public.geographies
  WHERE source='openstreetmap' AND type='state' AND country_code='IN'
    AND geom IS NOT NULL AND ST_Covers(geom,v_center_geom);

  IF v_parent_count<>1 THEN
   IF v_existing_id IS NOT NULL AND v_existing_parent_id IS NOT NULL THEN
    v_parent_id:=v_existing_parent_id;
   ELSE
    RAISE EXCEPTION 'Could not resolve exactly one current state parent for % (source_id %, candidates %)',
      v_name,v_source_id,v_parent_count;
   END IF;
  END IF;

  IF v_existing_id IS NOT NULL THEN
   UPDATE public.geographies SET
    name=v_name,official_name=v_name,type=v_type,country_code='IN',parent_id=v_parent_id,
    source_type=v_source_type,source_id=v_source_id,source_url=p->>'source_url',
    code=v_constituency_number,
    metadata=jsonb_build_object('source','datameet','source_kind',v_source_kind,
      'source_id',v_source_id,'vintage',p->>'vintage','state_name',p->>'state_name',
      'state_code',v_state_code,'constituency_number',v_constituency_number,
      'category',p->>'category','wikidata_qid',p->>'wikidata_qid'),
    geom=v_geom,center=v_center,category='political',updated_at=now()
   WHERE id=v_existing_id;
  ELSE
   INSERT INTO public.geographies (
    name,official_name,slug,type,category,country_code,parent_id,source_type,source_id,
    code,admin_level,source,source_url,metadata,geom,center
   ) VALUES (
    v_name,v_name,null,v_type,'political','IN',v_parent_id,v_source_type,v_source_id,
    v_constituency_number,null,'datameet',p->>'source_url',
    jsonb_build_object('source','datameet','source_kind',v_source_kind,'source_id',v_source_id,
      'vintage',p->>'vintage','state_name',p->>'state_name','state_code',v_state_code,
      'constituency_number',v_constituency_number,'category',p->>'category',
      'wikidata_qid',p->>'wikidata_qid'),
    v_geom,v_center
   );
  END IF;
  v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END;
$function$;

DO $postflight$
DECLARE v_states integer; v_districts integer; v_constituencies integer; v_total integer;
BEGIN
 SELECT count(*) INTO v_states FROM public.geographies
 WHERE source='openstreetmap' AND type='state' AND country_code='IN' AND code IS NOT NULL;
 SELECT count(*) INTO v_districts FROM public.geographies
 WHERE source='openstreetmap' AND type='district' AND code IS NOT NULL;
 SELECT count(*) INTO v_constituencies FROM public.geographies
 WHERE source='datameet' AND type IN ('assembly_constituency','parliamentary_constituency') AND code IS NOT NULL;
 SELECT count(*) INTO v_total FROM public.geographies WHERE code IS NOT NULL;
 IF v_states<>36 OR v_districts<>126 OR v_constituencies<>4638 OR v_total<>4800 THEN
  RAISE EXCEPTION 'Unexpected code counts: states %, districts %, constituencies %, total %',
    v_states,v_districts,v_constituencies,v_total;
 END IF;
END;
$postflight$;

COMMENT ON INDEX public.geographies_code_country_type_parent_uidx IS
 'Canonical code uniqueness scoped to parent; political rows additionally retain source state_code provenance.';
COMMIT;
NOTIFY pgrst,'reload schema';
