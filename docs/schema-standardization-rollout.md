# Schema standardization rollout

## Target canonical model

| Area | Canonical object | Contract |
| --- | --- | --- |
| Geography | `public.geographies` | One physical table for administrative, political and local-government geographies; `public.geography` remains reserved by PostGIS |
| Geography classification | `type`, `category` | Replaces `geography_type`, `boundary_category` |
| Geography identity | `source`, `source_type`, `source_id` | Provider, provider object type, provider object identifier |
| Geography external code | `code` | Source code such as an LGD code; uniqueness is scoped by country and geography type |
| Person source identity | `person.source`, `person.source_id` | Replaces `source_system` |
| Governance source identity | `governance.source`, `governance.source_id` | Replaces `source_system` |
| Person/service relationship | `person_service` | Person-to-service affiliation |
| Person education/profession | `person_education`, `person_profession` | Normalized relationships; reference tables remain canonical |

The target geography architecture has one physical table named `public.geographies`. It uses the canonical columns `type`, `category`, `source`, `source_type`, `source_id` and `code`. The old `geography_unit` view and legacy `geographies` view are removed. During the application rollout, `geography_boundary` remains temporarily as a security-invoker compatibility view over the new table so the currently deployed frontend and repair scripts continue working. That view is removed after the new frontend is deployed. The old `geography_type`, `boundary_category`, `osm_type` and `osm_id` compatibility fields are not stored. RPC payload fields retained for API compatibility are derived from canonical source identity rather than stored as duplicate columns.

`source_type` is deliberately provider-neutral. For OpenStreetMap it can contain `relation`, while other providers may use values such as `datameet` or `datameet_pc_2019`. Do not rewrite provider names or treat every source object as an OSM object.

## Rollout phases

1. **Expand:** Add canonical geography code and source identity fields, plus compatibility views and source synchronization so deployed clients continue to work.
2. **Application cutover:** Move React hooks, admin tools, importers, export workflows and Edge Functions to the canonical names. Keep RPC response contracts compatible where clients still rely on them.
3. **Contract:** Remove legacy OSM identity columns and compatibility views, make `public.geographies` the physical table, and rebind dependent RPCs with their grants and security settings.
4. **Verify:** Compare row counts and identity coverage, geometry counts and samples, foreign keys, indexes, RLS policies, grants, function behavior and export output before and after the contract migration.

## Production audit baseline

Read-only audit of the production project on 2026-12-01, before the final table-name consolidation:

- Physical table: `public.geography_boundary`; `public.geographies` and `public.geography_unit` are currently compatibility views.
- Geography rows: 6,875.
- Rows with geometry: 6,752.
- Rows with canonical `source_id`: 6,752; none are missing `source_type`.
- OpenStreetMap relation records: 2,114; all have numeric `source_id` values and `source_type = 'relation'`.
- Datameet records with source identity: 4,638.
- Geography `code` column exists but LGD code values are still empty; the LGD code import is a separate data-mapping step.
- `person_service_affiliation`, `person_education` and `person_profession` currently contain no rows.
- `person.education`, `person.profession`, `person.qualification` and `person.biography` currently contain no populated values.

This is an audit snapshot, not a guarantee that production data will remain unchanged before deployment. Re-run all checks immediately before the contract migration.

## Migration-history caution

The production Supabase migration history does not exactly match the migration files in the repository. Some applied migrations have different versions/names from the corresponding repository files, and the live GeoJSON export RPC is not represented by the expected repository migration entry. Do not run a blind `supabase db push` or replay historical migrations. Apply only the reviewed new migration(s), after reconciling the live schema and checking the migration ledger.

## Safety rules

- Use only `type`, `category`, `source`, `source_type`, `source_id` and `code` as stored geography classification and identity fields.
- Derive any required OSM-specific API values from `source`, `source_type` and `source_id`; do not store a second OSM identity.
- Preserve table ownership, RLS, policies, grants, indexes, constraints, foreign keys and function security/search-path settings during the physical rename.
- The contract migration must be transaction-safe and must stop if preflight data checks fail.
- Do not apply the production migration until the preview application and migration have been reviewed and approved.
