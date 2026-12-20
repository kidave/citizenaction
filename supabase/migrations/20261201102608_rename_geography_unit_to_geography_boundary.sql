-- Rename the canonical physical geography table to a domain-specific name.
-- Keep both previous API names as compatibility views during the client transition.

DO $preflight$
BEGIN
  IF to_regclass('public.geography_unit') IS NULL
     OR (SELECT relkind FROM pg_class WHERE oid = to_regclass('public.geography_unit')) <> 'r' THEN
    RAISE EXCEPTION 'Expected public.geography_unit to be the physical table';
  END IF;
  IF to_regclass('public.geography_boundary') IS NOT NULL THEN
    RAISE EXCEPTION 'public.geography_boundary already exists; refusing to overwrite it';
  END IF;
  IF to_regclass('public.geographies') IS NULL
     OR (SELECT relkind FROM pg_class WHERE oid = to_regclass('public.geographies')) <> 'v' THEN
    RAISE EXCEPTION 'Expected public.geographies to be the legacy compatibility view';
  END IF;
END;
$preflight$;

ALTER TABLE public.geography_unit RENAME TO geography_boundary;

-- Rename table-owned constraints. Foreign keys in other tables follow the
-- renamed relation automatically and do not need to be recreated.
ALTER TABLE public.geography_boundary RENAME CONSTRAINT geography_unit_pkey TO geography_boundary_pkey;
ALTER TABLE public.geography_boundary RENAME CONSTRAINT geography_unit_category_check TO geography_boundary_category_check;
ALTER TABLE public.geography_boundary RENAME CONSTRAINT geography_unit_parent_id_fkey TO geography_boundary_parent_id_fkey;
ALTER TABLE public.geography_boundary RENAME CONSTRAINT geography_unit_source_identity_check TO geography_boundary_source_identity_check;
ALTER TABLE public.geography_boundary RENAME CONSTRAINT geography_unit_status_check TO geography_boundary_status_check;
ALTER TABLE public.geography_boundary RENAME CONSTRAINT geography_unit_type_check TO geography_boundary_type_check;
ALTER TABLE public.geography_boundary RENAME CONSTRAINT geography_unit_created_by_fkey TO geography_boundary_created_by_fkey;
ALTER TABLE public.geography_boundary RENAME CONSTRAINT geography_unit_updated_by_fkey TO geography_boundary_updated_by_fkey;

-- Rename indexes so operational names match the canonical table.
ALTER INDEX public.geography_unit_category_idx RENAME TO geography_boundary_category_idx;
ALTER INDEX public.geography_unit_code_country_type_uidx RENAME TO geography_boundary_code_country_type_uidx;
ALTER INDEX public.geography_unit_geom_gist_idx RENAME TO geography_boundary_geom_gist_idx;
ALTER INDEX public.geography_unit_name_idx RENAME TO geography_boundary_name_idx;
ALTER INDEX public.geography_unit_parent_id_idx RENAME TO geography_boundary_parent_id_idx;
ALTER INDEX public.geography_unit_source_identity_idx RENAME TO geography_boundary_source_identity_idx;
ALTER INDEX public.geography_unit_source_identity_uidx RENAME TO geography_boundary_source_identity_uidx;
ALTER INDEX public.geography_unit_type_parent_idx RENAME TO geography_boundary_type_parent_idx;
ALTER INDEX public.idx_geography_unit_status_type RENAME TO idx_geography_boundary_status_type;

ALTER POLICY geography_unit_public_read ON public.geography_boundary RENAME TO geography_boundary_public_read;

-- SQL and PL/pgSQL function bodies are not all dependency-rewritten when a
-- table is renamed. Recreate every public function that explicitly targets
-- the old physical table name, preserving its signature, owner, grants,
-- security mode and search_path.
DO $functions$
DECLARE
  v_oid oid;
  v_definition text;
BEGIN
  FOR v_oid IN
    SELECT p.oid
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND pg_get_functiondef(p.oid) LIKE '%public.geography_unit%'
  LOOP
    v_definition := pg_get_functiondef(v_oid);
    v_definition := replace(v_definition, 'public.geography_unit', 'public.geography_boundary');
    EXECUTE v_definition;
  END LOOP;
END;
$functions$;

-- Preserve the previous canonical API name as an automatically updatable,
-- security-invoker view. The base table's RLS policies remain authoritative.
CREATE VIEW public.geography_unit
WITH (security_invoker = true)
AS
SELECT *
FROM public.geography_boundary;

GRANT SELECT, INSERT, UPDATE, DELETE
ON public.geography_unit
TO anon, authenticated, service_role;

COMMENT ON TABLE public.geography_boundary IS
  'Canonical geography boundary records, including administrative, political and local-government boundaries.';
COMMENT ON VIEW public.geography_unit IS
  'Compatibility view for the former geography_unit table name. New application code should use public.geography_boundary.';
COMMENT ON VIEW public.geographies IS
  'Legacy compatibility view exposing historical geography column names and OSM aliases over public.geography_boundary.';

-- Ensure the API sees the renamed table and compatibility view.
NOTIFY pgrst, 'reload schema';
