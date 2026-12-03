-- Remove country_code from geography code uniqueness.
-- Codes are unique within their geography type and parent; political constituency
-- codes additionally retain state_code as part of the existing uniqueness contract.

BEGIN;

DO $preflight$
DECLARE
  v_duplicates text;
BEGIN
  SELECT string_agg(
    format(
      'type=%s, parent_id=%s, state_code=%s, code=%s, rows=%s',
      d.type,
      d.parent_id,
      d.state_code,
      d.code,
      d.row_count
    ),
    E'\n'
  )
  INTO v_duplicates
  FROM (
    SELECT
      type,
      coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid) AS parent_id,
      CASE
        WHEN type IN ('assembly_constituency', 'parliamentary_constituency')
          THEN coalesce(metadata->>'state_code', '')
        ELSE ''
      END AS state_code,
      code,
      count(*) AS row_count
    FROM public.geographies
    WHERE code IS NOT NULL
      AND btrim(code) <> ''
    GROUP BY
      type,
      coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
      CASE
        WHEN type IN ('assembly_constituency', 'parliamentary_constituency')
          THEN coalesce(metadata->>'state_code', '')
        ELSE ''
      END,
      code
    HAVING count(*) > 1
    ORDER BY count(*) DESC, type, code
    LIMIT 10
  ) d;

  IF v_duplicates IS NOT NULL THEN
    RAISE EXCEPTION
      'Cannot remove country_code from geography code uniqueness: duplicate keys exist. Resolve these collisions first:%',
      E'\n' || v_duplicates;
  END IF;
END;
$preflight$;

DROP INDEX IF EXISTS public.geographies_code_country_type_parent_uidx;

CREATE UNIQUE INDEX geographies_code_type_parent_uidx
ON public.geographies (
  type,
  coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
  (
    CASE
      WHEN type IN ('assembly_constituency', 'parliamentary_constituency')
        THEN coalesce(metadata->>'state_code', '')
      ELSE ''
    END
  ),
  code
)
WHERE code IS NOT NULL
  AND btrim(code) <> '';

COMMENT ON INDEX public.geographies_code_type_parent_uidx IS
  'Canonical geography code uniqueness scoped by type and parent; political constituencies additionally include state_code.';

COMMIT;

NOTIFY pgrst, 'reload schema';
