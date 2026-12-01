# Geography GeoJSON export

Exports all non-null geometries from `public.geographies` into one validated
GeoJSON FeatureCollection. The exporter uses a keyset-paginated Supabase RPC,
so it does not build the entire dataset in one SQL response.

## GitHub Actions

The `Geography GeoJSON export` workflow runs weekly and can also be started
manually from **Actions → Geography GeoJSON export → Run workflow**.

It uses the repository's existing GitHub Actions secrets:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

The completed `citizenaction-geographies.geojson` is uploaded as a workflow
artifact for 30 days. Download the artifact from the completed workflow run
and upload the GeoJSON to MapTiler Cloud as a vector tileset.

## Database migration

Apply
`supabase/migrations/20261110110000_add_geography_geojson_export_rpc.sql`
before running the workflow. It creates a read-only, keyset-paginated RPC
restricted to the `service_role`.

## Local execution

Requires Python 3.12 and the dependencies in `requirements.txt`.

Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the environment, then run:

```bash
python scripts/geography/export_geojson.py
```

Optional environment variables:

- `BATCH_SIZE`: 1–500; defaults to 250.
- `OUTPUT_PATH`: output file path; defaults to
  `citizenaction-geographies.geojson`.

The exporter validates each feature, rejects duplicate IDs, validates the
completed JSON, and only renames the temporary file after a successful export.


## Canonical geography identifiers

The canonical identity fields have separate meanings:

- `source`: provider, such as `openstreetmap` or `datameet`.
- `source_type`: provider object/dataset type, such as OSM `relation` or DataMeet dataset type.
- `source_id`: provider's stable identifier. OSM relations retain their relation ID; DataMeet records retain the original dataset identifier (including composite assembly IDs).
- `code`: official/domain code. Indian state and district rows use LGD codes; parliamentary and assembly constituencies use their constituency number.

The code backfill migration assigns state LGD codes from the supplied 36-state/UT LGD workbook, district LGD codes only where `metadata.lgd_code` is already present, and DataMeet constituency numbers from `metadata.constituency_number`. It deliberately leaves unmatched district codes null. It does not rewrite `source_id` or discard source metadata.

DataMeet `state_code` is retained as provider provenance and is not treated as a reliable current LGD parent key: historical records can use former state codes/names after state reorganisation. The importer resolves the current state parent spatially against OSM state geometries and preserves the established parent for an existing record if the geometry does not yield exactly one state match.

Code uniqueness is scoped by country, geography type and parent. Political codes also include the original DataMeet `state_code` in the uniqueness scope to preserve distinct historical constituencies under merged current administrative parents.

The OSM district fetch workflow remains read-only. It discovers and exports relations; it does not write them to Supabase. Any future OSM import must keep the OSM relation ID in `source_id` and populate `code` only from an authoritative LGD code, never from the relation ID.
