-- The canonical geography code is stored only in public.geographies.code.
-- Remove the historical metadata duplicate after verifying it matches the column.

BEGIN;

DO $preflight$
DECLARE
  v_conflicts integer;
BEGIN
  SELECT count(*) INTO v_conflicts
  FROM public.geographies
  WHERE source = 'openstreetmap'
    AND type = 'district'
    AND metadata ? 'lgd_code'
    AND metadata->>'lgd_code' IS DISTINCT FROM code;

  IF v_conflicts > 0 THEN
    RAISE EXCEPTION
      'Cannot remove metadata.lgd_code: % OSM district rows have a missing or conflicting canonical code.',
      v_conflicts;
  END IF;
END;
$preflight$;

UPDATE public.geographies
SET metadata = metadata - 'lgd_code',
    updated_at = now()
WHERE source = 'openstreetmap'
  AND type = 'district'
  AND metadata ? 'lgd_code';

COMMIT;

NOTIFY pgrst, 'reload schema';
