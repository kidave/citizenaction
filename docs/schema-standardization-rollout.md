# Schema standardization rollout

## Canonical model

| Area | Canonical object | Contract |
| --- | --- | --- |
| Geography | `public.geography_boundary` | Physical canonical table for administrative, political and local-government boundaries; `public.geography` remains reserved by PostGIS |
| Geography classification | `type`, `category` | Replaces `geography_type`, `boundary_category` |
| Geography identity | `source`, `source_type`, `source_id` | Provider, provider object type, provider object identifier |
| Geography external code | `code` | Source code such as an LGD code; uniqueness is scoped by country and geography type |
| Person source identity | `person.source`, `person.source_id` | Replaces `source_system` |
| Governance source identity | `governance.source`, `governance.source_id` | Replaces `source_system` |
| Person/service relationship | `person_service` | Person-to-service affiliation |
| Person education/profession | `person_education`, `person_profession` | Normalized relationships; reference tables remain canonical |

`public.geography_unit` is retained as a compatibility view over `public.geography_boundary`; new application code must query `geography_boundary`. `public.geographies` remains a separate legacy compatibility view exposing older column names and computed OSM aliases. Four geography mutation RPCs continue returning the `geographies` view row shape so older RPC consumers are not broken.

`source_type` is deliberately provider-neutral. For OpenStreetMap it can contain `relation`, while other providers may use values such as `datameet` or `datameet_pc_2019`. Do not rewrite provider names or treat every source object as an OSM object.

## Rollout phases

1. **Expand:** Add canonical geography code and source identity fields, plus compatibility views and source synchronization so deployed clients continue to work.
2. **Application cutover:** Move React hooks, admin tools, importers, export workflows and Edge Functions to the canonical names. Keep RPC response contracts compatible where clients still rely on them.
3. **Contract:** After every caller is updated and verified, rename the physical geography table and columns, rename source columns and the service relationship table, remove legacy OSM identity columns and empty person profile columns, and recreate dependent RPCs with their grants and security settings.
4. **Verify:** Compare row counts and identity coverage, geometry counts and samples, foreign keys, indexes, RLS policies, grants, function behavior and export output before and after the contract migration.
5. **Naming refinement:** Rename the physical `geography_unit` table to `geography_boundary`. Keep `geography_unit` as a short-term compatibility view with canonical columns and `geographies` as the legacy-column compatibility view.

## Production audit baseline

Read-only audit of the production project on 2026-12-01:

- `geographies`: 6,875 rows.
- OpenStreetMap relation records: 2,114; all have numeric `source_id` values and `source_type = 'relation'`.
- Geography rows with `source_id`: 2,657; none are missing `source_type`.
- `person_service_affiliation`, `person_education` and `person_profession` currently contain no rows.
- `person.education`, `person.profession`, `person.qualification` and `person.biography` currently contain no populated values.
- `governance.code` already exists; `geography_boundary.code` did not exist before phase 1 and is initially empty; the LGD code import is a separate data-mapping step.

This is an audit snapshot, not a guarantee that production data will remain unchanged before deployment. Re-run all checks immediately before the contract migration.

## Migration-history caution

The production Supabase migration history does not exactly match the migration files in the repository. Some applied migrations have different versions/names from the corresponding repository files, and the live GeoJSON export RPC is not represented by the expected repository migration entry. Do not run a blind `supabase db push` or replay historical migrations. Apply only the reviewed new migration(s), after reconciling the live schema and checking the migration ledger.

## Safety rules

- Do not drop `osm_type` or `osm_id` until every RPC, Edge Function, script and UI consumer has moved to `source_type` and `source_id`.
- Do not drop `source_system` until all importers and existing deployed clients use `source`.
- Do not drop person legacy columns until UI, importers and RPCs no longer select or write them.
- Preserve table ownership, RLS, policies, grants, indexes, constraints, foreign keys and function security/search-path settings during the physical rename.
- The contract migration must be transaction-safe and must stop if preflight data checks fail.
