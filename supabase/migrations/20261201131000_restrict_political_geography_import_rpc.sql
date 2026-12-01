BEGIN;
REVOKE ALL ON FUNCTION public.import_political_geographies(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.import_political_geographies(jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.import_political_geographies(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.import_political_geographies(jsonb) TO service_role;
COMMIT;