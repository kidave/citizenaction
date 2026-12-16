# Digital Sansad import pipeline

## Pipeline design

The import process is deliberately staged. Each stage has one responsibility and can be rerun independently.

1. **Raw person payloads** — import each House's complete member object and stable source identity.
2. **Person details** — normalise DOB, gender, marital status, social category, phone and email directly in Supabase from raw metadata.
3. **Photos** — upload source images to the `governance` Storage bucket and update `person.image_url`.
4. **House memberships** — create Lok Sabha/Rajya Sabha membership appointments and term links.
5. **Party affiliations** — resolve/create political-party governance records and separate party appointments.
6. **Constituencies and States** — resolve geography relationships independently.

Do not combine these stages into a single long-running importer. Each should have its own report, retry behavior and idempotency rules.

## 1. Raw person import

The current importer is `import_raw_members.py`. It only creates or updates House-specific people and stores the complete source member object in `person.metadata.source_payloads`.

Preview both Houses:

```powershell
python scripts\digital_sansad\import_raw_members.py --house both --report digital-sansad-raw-preview.json
```

Preview a single member:

```powershell
python scripts\digital_sansad\import_raw_members.py --house lok_sabha --member-id 5071
python scripts\digital_sansad\import_raw_members.py --house rajya_sabha --member-id 2717
```

Apply after reviewing the report:

```powershell
python scripts\digital_sansad\import_raw_members.py --apply --house both --report digital-sansad-raw-import-report.json
```

Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the local shell before applying. Never commit or expose the service-role key.

### Raw import rules

- Lok Sabha source identity: `source = 'sansad'`, `source_id = mpsno`.
- Rajya Sabha source identity: `source = 'sansad'`, `source_id = 'RS:' || mpsno`.
- House identities are intentionally independent. Do not merge same-name members across Houses during import.
- Preserve the complete original API object, including unknown fields, without normalising or dropping values.
- Existing people are updated only in source-payload metadata; curated person columns and unrelated metadata are preserved.
- The raw importer does not write `person_name`, map demographic fields, create appointments, resolve parties/geographies, or upload photos.
- Re-running the stage is idempotent using the stable source identity.

The previous `import_members.py` and `import_rajya_sabha_members.py` all-in-one write entry points are retired and refuse to run. Their existing helper functions remain temporarily for compatibility and regression tests. Do not use them for imports.

## 2. Person-detail normalisation in Supabase

Person records contain their complete House-specific source objects under `person.metadata.source_payloads.lok_sabha_member` or `person.metadata.source_payloads.rajya_sabha_member`. Run `scripts/digital_sansad/sql/normalize_person_details.sql` in the Supabase SQL Editor. It maps available source metadata into existing `person` columns and leaves original payloads unchanged.

| Source | Canonical field |
|---|---|
| `categoryCode` | `social_category` (`sc`, `st`, `obc`, `general`) |
| `dob` | `birth_date` |
| `gender` | `gender` |
| `maritalStatus` | `marital_status` |
| `personalPhone` / `phones[0]` | `phone` (classification suffixes removed; leading zeroes preserved) |
| `email[]` | `email` (first valid non-Sansad email preferred; official Sansad email is fallback) |

Unrecognised or missing source values do not erase existing canonical values. The SQL is idempotent and can be rerun after a raw import. Unknown marital-status values such as `Other` are not forced into an unrelated enum value.

## 3. GitHub Actions

Workflow: `.github/workflows/digital-sansad-member-sync.yml`.

- Pull requests and scheduled runs perform dry-runs.
- Manual runs default to dry-run.
- A manual run writes only when `apply=true`.
- Select `both`, `lok_sabha`, or `rajya_sabha`.
- `member_id` is allowed only with one selected House.
- The workflow runs only the raw person importer and uploads a JSON report artifact for 90 days.
- It does not publish reports to Supabase or run mapping/photo/appointment stages.

Required repository secrets: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

## 4. Political-party catalogue

Party catalogue import remains separate from member ingestion. Use `import_parties.py` only when deliberately importing a reviewed party dataset. Resolve existing parties first and create only genuinely missing party records. Party-member appointments are not created by the raw person stage.

## Local setup (PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r scripts\digital_sansad\requirements.txt
```
