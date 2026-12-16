#!/usr/bin/env python3
"""Import complete raw Digital Sansad person payloads only.

This stage creates/updates House-specific person identities and stores the
complete source member object in person.metadata.source_payloads. It does not
map demographics, create appointments/parties/geographies, or upload photos.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from collections import defaultdict
from typing import Any

try:
    from scripts.digital_sansad.import_members import (
        fetch_all_members, source_identity as ls_identity,
        source_person_name as ls_name, fetch_existing_people,
        supabase_request, clean, slugify,
    )
    from scripts.digital_sansad.import_rajya_sabha_members import (
        make_session, fetch_sitting_members, rs_identity, rs_member_name,
    )
    from scripts.public_officials.name_normalization import normalize_person_name
except ModuleNotFoundError:
    # Direct execution sets sys.path[0] to scripts/digital_sansad, not the repo root.
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
    from scripts.digital_sansad.import_members import (
        fetch_all_members, source_identity as ls_identity,
        source_person_name as ls_name, fetch_existing_people,
        supabase_request, clean, slugify,
    )
    from scripts.digital_sansad.import_rajya_sabha_members import (
        make_session, fetch_sitting_members, rs_identity, rs_member_name,
    )
    from scripts.public_officials.name_normalization import normalize_person_name

LS_SOURCE_URL = "https://sansad.in/ls/members"
RS_SOURCE_URL = "https://sansad.in/rs/members"
PAGE_SIZE = 100


def source_rows(house: str, args: argparse.Namespace) -> tuple[list[dict[str, Any]], int | None]:
    if house == "lok_sabha":
        return fetch_all_members(args.page_size, args.max_pages, args.timeout,
                                 args.limit_records, args.member_id)
    session = make_session()
    return fetch_sitting_members(session, args.page_size, args.max_pages,
                                 args.timeout, args.limit_records)


def identity_and_name(house: str, row: dict[str, Any]) -> tuple[str | None, str | None]:
    if house == "lok_sabha":
        return ls_identity(row), ls_name(row)
    identity = rs_identity(row)
    return (f"RS:{identity}" if identity else None), rs_member_name(row)


def merge_source_payload(existing_metadata: Any, house: str,
                         row: dict[str, Any]) -> dict[str, Any]:
    metadata = dict(existing_metadata) if isinstance(existing_metadata, dict) else {}
    payloads = metadata.get("source_payloads")
    payloads = dict(payloads) if isinstance(payloads, dict) else {}
    payloads["lok_sabha_member" if house == "lok_sabha" else "rajya_sabha_member"] = row
    metadata["source_payloads"] = payloads
    metadata.setdefault("official_source", "Digital Sansad")
    metadata.setdefault("official_source_url",
                        LS_SOURCE_URL if house == "lok_sabha" else RS_SOURCE_URL)
    metadata["source_payload_stage"] = "raw"
    return metadata


def group_rows(rows: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    groups: dict[tuple[str, ...], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        groups[tuple(sorted(row))].append(row)
    return list(groups.values())


def run_house(house: str, args: argparse.Namespace,
              supabase_url: str | None, supabase_key: str | None) -> dict[str, Any]:
    rows, advertised = source_rows(house, args)
    if args.member_id and house == "rajya_sabha":
        rows = [row for row in rows if rs_identity(row) == args.member_id]
    if args.member_id and house == "lok_sabha":
        rows = [row for row in rows if ls_identity(row) == args.member_id]
    if args.limit_records is None and not args.member_id and len(rows) < args.min_source_records:
        raise RuntimeError(
            f"{house}: only {len(rows)} rows fetched; minimum is {args.min_source_records}. "
            "Refusing a potentially partial source response."
        )

    existing: list[dict[str, Any]] = []
    if supabase_url and supabase_key:
        existing = fetch_existing_people(supabase_url, supabase_key)
    existing_by_identity = {
        (str(person.get("source") or ""), str(person.get("source_id") or "")): person
        for person in existing
        if person.get("source") == "sansad" and person.get("source_id")
    }
    reserved_slugs = {
        str(person["slug"]) for person in existing if clean(person.get("slug"))
    }

    upserts: list[dict[str, Any]] = []
    seen: set[str] = set()
    skipped = 0
    updated = 0
    created = 0
    for row in rows:
        source_id, original_name = identity_and_name(house, row)
        name = normalize_person_name(original_name) if original_name else None
        if not source_id or not name or source_id in seen:
            skipped += 1
            continue
        seen.add(source_id)
        existing_person = existing_by_identity.get(("sansad", source_id))
        metadata = merge_source_payload(
            existing_person.get("metadata") if existing_person else None, house, row
        )
        if existing_person:
            # Update only raw metadata. Preserve manually curated person fields.
            upserts.append({
                "id": existing_person["id"], "source": "sansad",
                "source_id": source_id, "metadata": metadata,
            })
            updated += 1
        else:
            base_slug = slugify(name)
            slug = base_slug
            suffix = 2
            while slug in reserved_slugs:
                slug = f"{base_slug}-{suffix}"
                suffix += 1
            reserved_slugs.add(slug)
            upserts.append({
                "name": name, "slug": slug, "source": "sansad",
                "source_id": source_id, "metadata": metadata,
            })
            created += 1

    report = {
        "stage": "raw_person_payload",
        "house": house,
        "source_url": LS_SOURCE_URL if house == "lok_sabha" else RS_SOURCE_URL,
        "advertised_total": advertised,
        "fetched_rows": len(rows),
        "unique_source_identities": len(seen),
        "skipped_rows": skipped,
        "planned_created": created if (supabase_url and supabase_key) else None,
        "planned_updated": updated if (supabase_url and supabase_key) else None,
        "planned_upserts": len(upserts),
        "existing_identity_check": bool(supabase_url and supabase_key),
        "applied": bool(args.apply),
        "results": {"upserted": 0, "errors": []},
        "mapping_performed": False,
        "photos_uploaded": False,
        "appointments_created": False,
        "parties_created": False,
        "geographies_created": False,
    }
    if args.apply:
        if not supabase_url or not supabase_key:
            raise RuntimeError("--apply requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
        endpoint = supabase_url.rstrip("/") + "/rest/v1/person"
        for group in group_rows(upserts):
            for offset in range(0, len(group), 100):
                batch = group[offset:offset + 100]
                response = supabase_request(
                    "POST", endpoint, supabase_key,
                    params={"on_conflict": "id"},
                    json=batch,
                    headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
                )
                report["results"]["upserted"] += len(batch)
    else:
        report["results"]["upserted"] = 0
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true",
                        help="Write raw person payloads to Supabase. Default is dry-run.")
    parser.add_argument("--house", choices=("both", "lok_sabha", "rajya_sabha"), default="both")
    parser.add_argument("--page-size", type=int, default=PAGE_SIZE)
    parser.add_argument("--max-pages", type=int, default=1000)
    parser.add_argument("--limit-records", type=int)
    parser.add_argument("--member-id", help="One House-specific Digital Sansad mpsno.")
    parser.add_argument("--min-source-records", type=int, default=400)
    parser.add_argument("--timeout", type=int, default=60)
    parser.add_argument("--report", default="digital-sansad-raw-import-report.json")
    args = parser.parse_args()
    if args.member_id and args.house == "both":
        parser.error("--member-id requires exactly one House.")
    if args.member_id and args.limit_records is not None:
        parser.error("--member-id cannot be combined with --limit-records.")
    if args.page_size < 1 or args.max_pages < 1:
        parser.error("--page-size and --max-pages must be positive.")

    supabase_url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
    supabase_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if args.apply and not (supabase_url and supabase_key):
        parser.error("--apply requires Supabase credentials.")

    houses = ("lok_sabha", "rajya_sabha") if args.house == "both" else (args.house,)
    report = {"stage": "raw_person_payload", "houses": [], "errors": []}
    try:
        for house in houses:
            result = run_house(house, args, supabase_url, supabase_key)
            report["houses"].append(result)
            print(f"{house}: fetched={result['fetched_rows']}, "
                  f"created={result['planned_created']}, updated={result['planned_updated']}, "
                  f"applied={result['applied']}")
    except Exception as exc:
        report["errors"].append({"error": str(exc)})
        print(f"ERROR: {exc}", file=sys.stderr)
    with open(args.report, "w", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)
    print(f"Report written to {args.report}")
    return 1 if report["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
