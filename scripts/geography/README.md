# Geography GeoJSON export

Exports all non-null geometries from `public.geographies` into one validated
GeoJSON FeatureCollection. The exporter uses a keyset-paginated Supabase RPC,
so it does not build the entire dataset in one SQL response.

## GitHub Actions

The `Geography GeoJSON export` workflow runs on pushes to `main`, twice a
year (January 1 and July 1), and can also be started manually from
**Actions → Geography GeoJSON export → Run workflow**.

It uses the repository's existing GitHub Actions secrets:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

The completed `citizenaction-geographies.geojson` is uploaded as a workflow
artifact for 30 days. Download the artifact from the completed workflow run
and update the existing MapTiler Cloud tileset referenced by
`TILESET_ID` in `src/components/geography/GeographyTilesMap.jsx` (currently
`01a22557-2c61-7e35-b1bb-faae9162ae25`). Do not create a duplicate tileset;
if the target tileset changes, update `TILESET_ID` in the same code change.

## Database migration

Apply the latest canonical export RPC migration,
`supabase/migrations/20261201150000_canonical_geography_geojson_properties.sql`,
before running the workflow. It creates a read-only, keyset-paginated RPC
restricted to the `service_role`. MapTiler properties use canonical database
column names: `id`, `name`, `official_name`, `slug`, `type`, `category`,
`parent_id`, `admin_level`, `source`, `source_type`, `source_id`, `code`,
`source_url`, and `status`. The PostGIS `geom` column is represented by
GeoJSON's top-level `geometry`. Nested/array columns (`metadata`, `center`,
`other_names`) and internal audit fields remain in Supabase rather than being
sent as non-scalar MVT properties; `country_code` is also omitted. No legacy
property aliases are exported.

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

The OSM district workflow compares the OSM relation version against
`public.geographies.metadata.osm_version`. It fetches full boundary geometry
only for new relations or relations whose OSM version changed. The default
workflow mode is a dry run; selecting the explicit `sync` input applies the
delta through the service-role-only `sync_osm_districts` RPC. The RPC matches
OSM rows by `source='openstreetmap'`, `source_type='relation'`, and
`source_id`; it inserts new districts, updates changed geometries/attributes,
and leaves unchanged rows untouched. It never deletes districts missing from
an Overpass response. OSM relation IDs remain in `source_id`; `code` is
populated only from a numeric `ref:LGD:district` tag and never from the OSM
relation ID.
