# Digital Sansad import pipeline

> **Current pipeline (raw stage):** Run `scripts/digital_sansad/import_raw_members.py`. It imports each House's complete raw member payload into `person.metadata.source_payloads` and creates/updates only House-specific person identities. It does not map demographic fields, create House/party appointments, resolve constituencies or States, or upload photos. Those are separate, independently rerunnable stages. The old `import_members.py` and `import_rajya_sabha_members.py` write entry points are retired and intentionally refuse to run; their helper functions remain temporarily for compatibility/tests. The workflow now invokes only the raw importer and stores its report as a GitHub Actions artifact.

## Current raw import

Preview both Houses:

```powershell
python scripts\digital_sansad\import_raw_members.py --house both --report digital-sansad-raw-preview.json
```

Preview one House/member:

```powershell
python scripts\digital_sansad\import_raw_members.py --house lok_sabha --member-id 5071
python scripts\digital_sansad\import_raw_members.py --house rajya_sabha --member-id 2717
```

Apply only after reviewing the report:

```powershell
python scripts\digital_sansad\import_raw_members.py --apply --house both --report digital-sansad-raw-import-report.json
```

The raw stage:
- Stores the complete original member object, including unknown/future fields, without flattening or discarding values.
- Uses `sansad` + the Lok Sabha `mpsno` for Lok Sabha identity and `sansad` + `RS:{mpsno}` for Rajya Sabha identity.
- Never merges people by name across Houses; same-name House records remain separate pending later reconciliation.
- Updates only the source payload metadata for existing source identities, preserving manually curated person columns and unrelated metadata.
- Does not write `person_name`, map person details, create governance relationships, or process images.
- Is safe to rerun; the source identity is the stable key.

Person demographic/contact normalisation is performed directly in Supabase from the stored raw metadata, not in this importer. Photo upload, House memberships, party affiliations, and constituency/State mapping are separate stages.

---

# Digital Sansad member importer

Contains two House-specific importers for the official Digital Sansad directory: the existing Lok Sabha importer and the Rajya Sabha sitting-member/tenure importer. They share canonical person-name handling and the existing governance appointment model.

Source:
- Directory: https://sansad.in/ls/members
- Public listing API: https://sansad.in/api_ls/member

## Safety model

- Dry-run is the default. Use `--apply` only after reviewing the report.
- Refuses to run if fewer than 400 source rows are returned by default (the Lok Sabha has 543 seats); when the API advertises totals, pagination completeness is checked against those totals as well.
- Stores Digital Sansad member identity in `person.source = 'sansad'` and `person.source_id = mpsno`; Citizen Action's UUID remains the internal primary key. `metadata` is reserved for source details, not identity.
- Exact normalized-name matching is used only when it identifies exactly one existing person. Ambiguous matches are skipped and reported.
- Existing user-entered values are preserved; only missing public profile fields are enriched.
- Profile photos are copied from Digital Sansad into the existing public `governance` Storage bucket at `person/<person_id>.<ext>` after the database UUID is known; `person.image_url` stores the resulting public Storage URL. Unsupported or failed photos are reported and do not block the member import.
- `person.name` is the canonical public-facing display name. The shared `scripts/public_officials/name_normalization.py` helper removes leading honorifics (for example Shri, Smt., Dr. and Prof.) and collapses whitespace without removing meaningful name parts such as Kumar, Singh or Devi. It does not expand initials or guess first/middle/last-name components. The exact source spelling is retained separately in `public.person_name.source_name`, with the cleaned display form in `normalized_name` and a conservative matching key in `normalized_key`. Existing curated names are only cleaned when the difference is a removable honorific and both forms otherwise identify the same name.
- Current constituencies resolve against `geography` rows where `category = political` and `type = parliamentary_constituency`; matching checks canonical/official names and slugs, then `other_names`. Before direct geography matching, the importer now uses uniquely approved `sansad_constituency_mapping` rows, scoped by `source_state` when available: approved `other_name` rows resolve to their `geography_id`, while approved `former`/`successor` rows resolve through `historical_political_parliamentary_constituency.source_mapping_id`. Pending, rejected, state-mismatched, or ambiguous mappings are never applied. Approving an `other_name` in Admin → Geography adds the source label to the current geography, so the next dry run resolves it without a duplicate geography. Approved former constituencies are stored in `historical_political_parliamentary_constituency` with supporting source, dates, state context, and successor links, not in `geography`. A unique historical match is linked through `position_appointment.historical_constituency_id` while `geography_id` remains null. Ambiguous historical names require state context and are not guessed.
- Political parties are resolved against governance entities of type `political_party`, preferring `governance.source + source_id` when the member API exposes a party code and falling back to an unambiguous exact normalized name/abbreviation. Because the directory's party field is not term-specific, party appointments are created only for the current term rather than being projected onto historical Lok Sabha terms. Missing parties are created with the full source name and short name when available. The internal governance UUID remains the relationship key; no parallel party table is created. External identifiers live in the governance columns added by migration `20261028010000_governance_external_source_identity.sql`.
- People are imported independently from appointment eligibility: an unknown or ambiguous term can block an appointment, but not a valid person record. Appointment terms and dates come from source fields when available; the 18th Lok Sabha start date (2024-06-24) is only a fallback for that known term. A null `ended_at` means no end date was recorded, not conclusive proof that someone is currently sitting.
- Current and historical appointments are planned through the existing `governance` → `position` → `position_appointment` model when the source row identifies one term. Apply migration `20261101160000_sansad_constituency_review.sql` before running the importer; it adds the historical constituency relationship. Geography is optional; unresolved constituency names are reported and do not block an otherwise supported appointment. Later apply runs backfill a newly resolved geography onto an existing appointment only when its geography is still null; they never overwrite an already assigned geography. Scheduled runs remain dry-run only, so they report these proposed backfills but do not write them automatically. The importer requires exactly one `Parliament of India` record, then matches its `governance.type = legislative_house` Lok Sabha child through `parent_entity_id`, and reuses a single `Member of Parliament` position owned by Lok Sabha via canonical `position.governance_id`. For a member's current party affiliation, it reuses or creates the political-party governance entity and a `Party Member` position owned by that party, then creates a second appointment for the same person and term. The Lok Sabha appointment stores the matched parliamentary constituency UUID and official appointment phone/email when publicly provided; the party appointment has no constituency. Neither constituency labels nor geography UUIDs are copied into person metadata.
- The importer does not reject people because they are not current-term members. It creates one appointment for each explicitly listed term (for example `7,10,11` becomes three appointments); an unparseable or missing term is reported and does not block person import. A Lok Sabha appointment additionally requires a uniquely resolved constituency; unresolved/ambiguous constituencies are reported and skipped for the parliamentary appointment, but do not block a party-affiliation appointment. Generic statuses such as `active` are not enough to infer a current term. Re-running is idempotent by position + person + term. The source does not provide a verified party-joining date, so party appointments use the Lok Sabha term start as a clearly documented proxy, not as a claim about the actual joining date. Dry-run remains the default.
- Apply migrations `20261030170000_governance_type_political_party.sql`, `20261030183000_position_appointment_term.sql`, `20261030190000_position_governance_id_and_scoped_slug.sql`, `20261030200000_person_education.sql`, `20261031150000_person_external_source_identity.sql`, and `20261216090000_person_source_names.sql` before running the importer with `--apply`. The identity migration backfills unambiguous legacy `metadata.mpsno` values and leaves ambiguous duplicates for review. They add the political-party governance type, flexible appointment `term` and `status` fields, canonical `position.governance_id`, governance-scoped position slugs, and a legacy person `education` column (not written by the importer; education details are stored in structured `person.metadata.education`). The current-term start is recorded as 2024-06-24 (the first sitting of the 18th Lok Sabha). This member-list importer only imports Member of Parliament appointments; Speaker, Leader of Opposition, Chairperson and Deputy Chairperson remain distinct positions and must be linked only when a source record explicitly establishes those appointments. Historical career appointments are not inferred from the member listing and must be imported only from explicit term-level source data.
- The importer never deletes records.
- The report records source totals, matches, planned writes, and errors.

## Identity matching and demographic fields

The importer maps source-provided date of birth, gender, phone, and email to the existing nullable columns on `public.person`. It recognizes common field-name variants and normalizes `M`/`F` gender codes to the supported enum values. All contact values found in the source payload are also retained in `person.metadata.phones` and `person.metadata.emails`; the complete original member object remains in `person.metadata.source_payloads`.

When a source ID does not already identify a person, matching starts with the normalized full name. DOB and gender contradictions block a candidate; exact DOB, gender, phone, and email matches corroborate or disambiguate same-name candidates. Phone or email alone never causes a person merge. Multiple unresolved candidates and identity conflicts are reported rather than silently merged. A unique same-name candidate with no contradictory identity attributes can still be reused when the source does not publish additional identifiers.

The existing `person.birth_date`, `person.gender`, `person.phone`, and `person.email` columns are sufficient; no duplicate demographic/contact columns or mandatory-field constraints are introduced. The additive `person_name` table stores exact source spellings separately from the canonical `person.name`.

## Complete Digital Sansad source payload preservation

Both House importers retain the complete member-profile object returned by their respective member-list APIs in `person.metadata.source_payloads` (`lok_sabha_member` or `rajya_sabha_member`). This includes known and currently unmapped fields such as education/qualification, profession codes, contact details, demographic fields, biography/profile attributes, photo references, and any additional fields the API adds later. Existing normalized fields continue to populate dedicated person columns and structured metadata where supported; the raw source object is retained alongside them for later mapping.

The Rajya Sabha importer also retains each complete `term-years` record in the corresponding membership appointment metadata under `source_record`, including tenure, party, state, retirement/vacation fields, and any additional API fields. The party-affiliation appointment receives the same source tenure record. On reruns, source payloads are merged by endpoint key without replacing unrelated/user-curated metadata. Missing source values never overwrite populated person columns.

The `education-level` and `profession` endpoints currently provide lookup/taxonomy values rather than a separate member-by-member profile. Their codes/labels are retained when present in the member payload; the importer does not infer a person's qualification or profession from a taxonomy list alone. Photos continue to be copied into the existing governance Storage bucket when a usable image URL is provided.

## Person-name normalization

Apply `20261216090000_person_source_names.sql` before an apply run. This creates `public.person_name` to retain exact source spellings and normalized variants without overloading `person.name` or person metadata. The importer writes these records idempotently using the unique `(source, source_id, source_name)` key. Dry-run reports the number of source names and names changed by normalization; it does not write either table. The migration has not been applied automatically by this script.

## Historical and alternate constituency names

The geography admin editor supports a comma-separated list of alternate names and a status of `active` or `defunct`. To import historical members correctly, add a defunct parliamentary constituency as its own geography and preserve its former boundary when available. Add source spellings such as `Belgaum` to the existing geography's alternate names when they refer to the same geography. Do not add a former constituency as an alternate name of its successor: for example, Periyakulam must remain its own defunct geography rather than being aliased to Theni.

The importer matches canonical names before alternate names. If an alias matches more than one geography, it reports the constituency as ambiguous rather than guessing. If a source constituency is not present in geography, it remains unresolved; the importer does not create a boundary or map it to a current constituency automatically.

## Political-party directory import

The party dataset supplied for this project can be saved as `digital-sansad-parties.json` in the repository root. Importing this dataset is separate from importing members, so parties without a current member are retained too.

Preview without writing:

```powershell
python scripts\digital_sansad\import_parties.py digital-sansad-parties.json --report digital-sansad-party-preview.json
```

After reviewing the report and applying migration `20261028010000_governance_external_source_identity.sql` plus the preceding political-party type migration:

```powershell
python scripts\digital_sansad\import_parties.py digital-sansad-parties.json --apply --report digital-sansad-party-import-report.json
```

The importer stores `party_code` in `governance.source_id` and `digital_sansad` in `governance.source`. Citizen Action's generated `governance.id` remains the primary key. Re-running the importer reconciles records by source identity and will not create a second record for an already imported party. Name-based matches are only accepted when unambiguous; unrelated metadata and populated user-managed fields are preserved.

## Local setup (PowerShell)

Run from the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r scripts\digital_sansad\requirements.txt
```

Set these variables in the current PowerShell session (do not commit them):

```powershell
$env:SUPABASE_URL = "https://YOUR_PROJECT.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "YOUR_SERVICE_ROLE_KEY"
```

Preview the first source row only (not a specific member):

```powershell
python scripts\digital_sansad\import_members.py --limit-records 1 --report digital-sansad-test.json
```

Preview one specific member by Digital Sansad `mpsno` (recommended for a targeted test):

```powershell
python scripts\digital_sansad\import_members.py --member-id 344 --report digital-sansad-member-344.json
```

`--member-id` fetches the source listing and proceeds only if exactly one record has that stable ID. It cannot be combined with `--limit-records`. This is still a dry-run; no Supabase writes occur without `--apply`.

Write after reviewing the preview:

```powershell
python scripts\digital_sansad\import_members.py --apply --report digital-sansad-import-report.json
```

The service-role key bypasses RLS. Keep it private and use it only in a trusted local shell or GitHub Actions secret. The importer must not be exposed as a public web endpoint.

## GitHub Actions

The workflow runs every Sunday at 12:30 IST and performs a **dry-run only**. Pull requests from branches in this same repository also run a read-only dry-run against the live source and Supabase, then upload the JSON report as an artifact (the report is not published into Supabase from a PR). Pull requests from forks skip the importer so secrets are not exposed. Manual runs default to dry-run; a manual run writes to Supabase only when the `apply` input is explicitly set to `true`. A manual apply can process one complete House or both Houses; `member_id` is optional and is only allowed when exactly one House is selected.

Repository secrets required:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

Every run uploads its JSON report as an artifact for 90 days. Before enabling automatic writes, first review a full dry-run report, validate the data mappings, run a controlled initial import, and verify idempotency by running the importer again. Only then should the scheduled workflow be changed to apply automatically. The scheduled workflow only runs from the repository's default branch, so it takes effect after this PR is merged.

## Rajya Sabha member importer

The Rajya Sabha adapter is separate from the existing Lok Sabha importer so the Lok Sabha source parsing and appointment behavior remain unchanged.

Sources:
- Sitting roster: https://sansad.in/api_rs/member/sitting-members
- Individual tenure history: https://sansad.in/api_rs/member/term-years?mpCode={mpCode}
- Historical document index: https://sansad.in/cms/rs-pp/api/list-of-member-docs

Run a dry-run preview with:

    python scripts/digital_sansad/import_rajya_sabha_members.py --report rajya-sabha-preview.json

Preview one member by mpCode:

    python scripts/digital_sansad/import_rajya_sabha_members.py --member-id 2502 --report rajya-sabha-member-2502.json

Apply only after reviewing the report and confirming the existing schema migrations are applied:

    python scripts/digital_sansad/import_rajya_sabha_members.py --apply --report rajya-sabha-import-report.json

The adapter fetches the sitting roster and uses its `mpsno` field as the stable member identifier (legacy `mpCode` aliases remain supported). That identifier is passed as the `mpCode` query parameter to the term-years endpoint. Rajya Sabha people are imported independently from Lok Sabha and from manually curated people: the importer matches only an existing Rajya Sabha source identity on reruns, never a same-name person from another source or House. This intentionally allows the same individual to have separate Lok Sabha and Rajya Sabha person records until a later, controlled reconciliation and merge exercise. Rajya Sabha source IDs are namespaced as RS:{mpsno}, preventing collisions with Lok Sabha mpsno values. Exact source names are saved in public.person_name using source digital_sansad_rajya_sabha.

One Member of Rajya Sabha appointment is created per returned individual tenure. `term_id` is null; the existing `term` text stores the member-specific tenure label, with exact start/end dates where the source supplies them. Elected members resolve State labels against existing `type = state` geography records, including official alternate names in `other_names`. For example, Keralam resolves to Kerala and National Capital Territory of Delhi resolves to Delhi when those aliases are present. Nominated members have no `geography_id` and are identified in appointment metadata. The `GIS_CODE` field from the State-list endpoint is not used because the supplied values contain collisions and inconsistencies. An unmatched elected-member State label from the official tenure record is planned as its own geography with `type = state`, `category = administrative`, and `status = former`; it is created only with `--apply` and is never mapped to a modern successor State. Ambiguous labels are reported and skipped for manual review. A rerun resolves the created historical State and backfills only an empty appointment `geography_id`.

The party shown on each tenure record is resolved separately against existing `political_party` governance entities using the tenure's full party name and, when the roster's current full party name agrees with the tenure party, its abbreviation. Matching checks canonical name, `short_name`, and `slug` and refuses ambiguous collisions. Missing parties are planned with `domain = politics`, the full name, and a `short_name` when a reliable abbreviation is available; they are created only with `--apply`. The roster's current party abbreviation is never applied to a historical tenure when the party name differs. A separate party-member appointment is created for each tenure, with the same source-reported period.

Coverage limitation: this adapter imports members returned by the sitting-members endpoint and the tenure history returned for those members. It does not discover former Rajya Sabha members absent from the sitting roster and does not automatically extract historical PDFs, including the 1952-2019 bio-data and term-wise documents. The report states this limitation. Full historical coverage requires a verified all-members source or a reviewed historical PDF extraction dataset.

The existing Lok Sabha importer remains unchanged and is run separately:

    python scripts/digital_sansad/import_members.py

Both House-specific importers are dry-run by default and require --apply for database writes. They keep House-specific person identities separate until the later reconciliation step, while reusing political-party governance entities and the existing appointment/geography schema.

