#!/usr/bin/env python3
"""Import Rajya Sabha sitting members and their published individual tenure history.

The roster endpoint is the population source; term-years supplies each tenure.
Former members absent from the sitting roster and historical PDFs are not
automatically included. Dry-run is the default; --apply is required to write.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from collections import defaultdict
from datetime import date, datetime
from typing import Any

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

try:
    from scripts.digital_sansad.import_members import (
        clean, first, normalize_name, parse_date, to_person, slugify, unique_slug,
        fetch_existing_people, fetch_rest_rows, supabase_request, resolve_party,
        merge_missing, group_rows_by_insert_shape, upload_member_photo,
        should_upload_source_photo, resolve_geography,
    )
    from scripts.public_officials.name_normalization import normalize_person_name, person_name_key
except ModuleNotFoundError:
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
    from scripts.digital_sansad.import_members import (
        clean, first, normalize_name, parse_date, to_person, slugify, unique_slug,
        fetch_existing_people, fetch_rest_rows, supabase_request, resolve_party,
        merge_missing, group_rows_by_insert_shape, upload_member_photo,
        should_upload_source_photo, resolve_geography,
    )
    from scripts.public_officials.name_normalization import normalize_person_name, person_name_key

SOURCE_URL = "https://sansad.in/rs/members"
MEMBERS_API = "https://sansad.in/api_rs/member/sitting-members"
TERM_API = "https://sansad.in/api_rs/member/term-years"
SOURCE_NAME = "digital_sansad_rajya_sabha"
PERSON_SOURCE_PREFIX = "RS:"
DEFAULT_PAGE_SIZE = 50
MIN_SOURCE_RECORDS = 200
HEADERS = {
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-IN,en;q=0.9",
    "Referer": SOURCE_URL,
    "User-Agent": "CitizenActionDataImporter/1.0 (public civic data; contact via repository)",
}


def rs_identity(row: dict[str, Any]) -> str | None:
    """Return the stable roster identifier (mpsno in the current API response).

    The term-years endpoint names its query parameter mpCode; the roster's
    mpsno value is passed through as that endpoint's mpCode value.
    """
    return clean(first(row, "mpsno", "mpCode", "mpcode", "memberCode", "memberId", "member_id", "id"))


def rs_member_name(row: dict[str, Any]) -> str | None:
    return clean(first(row, "memberName", "member_name", "fullName", "full_name", "name", "mpName", "displayName"))


def index_rs_people_by_source(existing_people: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Index only Rajya Sabha source identities; never match across Houses by name."""
    return {
        clean(row.get("source_id")): row
        for row in existing_people
        if row.get("source") == "sansad"
        and clean(row.get("source_id"))
        and clean(row.get("source_id")).startswith(PERSON_SOURCE_PREFIX)
    }


def unwrap_list(payload: Any) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)], {}
    if not isinstance(payload, dict):
        raise ValueError("Unsupported Rajya Sabha API response type.")
    meta, current = payload, payload
    for key in ("data", "result", "response", "payload"):
        candidate = current.get(key)
        if isinstance(candidate, dict):
            meta, current = {**meta, **candidate}, candidate
            break
        if isinstance(candidate, list):
            return [item for item in candidate if isinstance(item, dict)], meta
    for key in ("records", "content", "members", "memberList", "memberDtoList", "results", "items", "data"):
        candidate = current.get(key)
        if isinstance(candidate, list):
            return [item for item in candidate if isinstance(item, dict)], meta
    raise ValueError("Could not locate member rows in API response; keys=" + ", ".join(list(meta)[:30]))


def advertised_total(meta: dict[str, Any]) -> int | None:
    for source in (meta, meta.get("pagination"), meta.get("meta"), meta.get("page")):
        if not isinstance(source, dict):
            continue
        for key in ("totalElements", "total_elements", "totalCount", "total", "recordsTotal"):
            try:
                if source.get(key) is not None:
                    return int(source[key])
            except (TypeError, ValueError):
                pass
    return None


def make_session() -> requests.Session:
    session = requests.Session()
    retry = Retry(
        total=5, connect=5, read=5, status=5, backoff_factor=1.25,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset({"GET"}), respect_retry_after_header=True,
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update(HEADERS)
    return session


def fetch_sitting_members(session: requests.Session, page_size: int, max_pages: int,
                          timeout: int, limit_records: int | None = None) -> tuple[list[dict[str, Any]], int | None]:
    rows: list[dict[str, Any]] = []
    total = None
    for page in range(1, max_pages + 1):
        params = {
            "state": "", "party": "", "gender": "", "page": page, "size": page_size,
            "ageFrom": "", "ageTo": "", "terms": "", "search": "", "locale": "en",
            "ministership": "", "membershipFrom": "", "membershipTo": "",
            "educationLevelCode": "", "degreeCode": "", "subjectCode": "",
            "professionCode1": "", "professionCode2": "", "professionCode3": "",
            "month": "", "mpFlag": "", "noOfChildren": "", "isFreedomFighter": "",
            "nominated": "",
        }
        response = session.get(MEMBERS_API, params=params, timeout=timeout)
        response.raise_for_status()
        batch, meta = unwrap_list(response.json())
        if total is None:
            total = advertised_total(meta)
        if not batch:
            break
        if limit_records is not None:
            batch = batch[:max(0, limit_records - len(rows))]
        rows.extend(batch)
        print(f"Rajya Sabha roster page {page}: {len(batch)} rows; fetched {len(rows)}")
        if limit_records is not None and len(rows) >= limit_records:
            break
        if total is not None and len(rows) >= total:
            break
        if len(batch) < page_size:
            break
        time.sleep(0.25)
    if limit_records is None and total is not None and len(rows) < total:
        raise RuntimeError(f"Incomplete roster: fetched {len(rows)} of {total} advertised rows.")
    return rows, total


def parse_rs_date(value: Any) -> str | None:
    """Parse an official tenure date, including a future scheduled retirement date."""
    raw = clean(value)
    if not raw:
        return None
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%Y-%m-%d", "%d %b %Y", "%d %B %Y"):
        try:
            parsed = datetime.strptime(raw, fmt).date()
            if parsed >= date(1900, 1, 1):
                return parsed.isoformat()
        except ValueError:
            continue
    return None


def parse_term_period(value: Any) -> tuple[str | None, str | None]:
    raw = clean(value)
    if not raw:
        return None, None
    parts = re.split(r"\s*[-–—]\s*", raw, maxsplit=1)
    if len(parts) != 2:
        return None, None
    return parse_rs_date(parts[0]), parse_rs_date(parts[1])


def parse_rs_term(record: dict[str, Any], roster_member: dict[str, Any] | None = None) -> dict[str, Any]:
    start, end = parse_term_period(first(record, "termPeriod", "term_period", "period"))
    state = clean(first(record, "state", "stateName", "state_name"))
    party = clean(first(record, "party", "partyName", "party_name"))
    reason = clean(first(record, "reasonAndVacation", "reason_and_vacation", "vacationReason", "reason"))
    vacation_date = parse_rs_date(first(record, "vacationDate", "vacation_date"))
    raw_number = first(record, "termNumber", "term_number", "termNo")
    try:
        term_number = int(raw_number) if raw_number is not None else None
    except (TypeError, ValueError):
        term_number = None

    nominated_value = normalize_name(str(first(roster_member or {}, "nominated", "isNominated", "membershipType", "memberType") or ""))
    nominated = nominated_value in {"true", "yes", "1", "y", "nominated", "nominated member"}
    if normalize_name(state or "") in {"nominated", "nominated member"}:
        nominated, state = True, None
    if not nominated and not state:
        state = clean(first(roster_member or {}, "state", "stateName", "state_name"))
        if normalize_name(state or "") in {"nominated", "nominated member"}:
            nominated, state = True, None

    today = date.today().isoformat()
    if end and end < today:
        status = "former"
    elif end and end >= today:
        status = "sitting"
    elif roster_member is not None:
        status = "sitting"
    else:
        status = "unknown"

    period_label = f"{start or 'unknown'}–{end or 'ongoing'}"
    term_label = f"Rajya Sabha tenure {term_number} ({period_label})" if term_number is not None else f"Rajya Sabha tenure ({period_label})"
    return {
        "term_number": term_number, "term": term_label,
        "started_at": start, "ended_at": end, "state_name": state,
        "party_name": party, "reason_and_vacation": reason,
        "vacation_date": vacation_date,
        "membership_type": "nominated" if nominated else "elected",
        "status": status,
        "source_record": record,
    }


def fetch_member_terms(session: requests.Session, mp_code: str, timeout: int) -> tuple[list[dict[str, Any]], int | None]:
    response = session.get(TERM_API, params={"mpCode": mp_code}, timeout=timeout)
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("records"), list):
        raise ValueError(f"Unexpected term-years response for mpCode={mp_code}.")
    try:
        expected = int(payload.get("termCount")) if payload.get("termCount") is not None else None
    except (TypeError, ValueError):
        expected = None
    records = [item for item in payload["records"] if isinstance(item, dict)]
    if expected is not None and len(records) < expected:
        raise RuntimeError(f"mpCode={mp_code}: expected {expected} terms, received {len(records)}.")
    return records, expected


def find_rs_governance(governance: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    parliaments = [row for row in governance if normalize_name(str(row.get("name") or "")) == "parliament of india"]
    parliament = parliaments[0] if len(parliaments) == 1 else None
    houses = [
        row for row in governance
        if normalize_name(str(row.get("name") or "")) == "rajya sabha"
        and row.get("type") in {"legislature", "legislature_house", "legislative_house"}
        and parliament is not None
        and str(row.get("parent_entity_id") or "") == str(parliament.get("id") or "")
    ]
    return parliaments, houses


def find_rs_member_positions(positions: list[dict[str, Any]], rs_governance_id: str) -> list[dict[str, Any]]:
    """Reuse either canonical or legacy Member of Parliament position under Rajya Sabha."""
    accepted_names = {"member of rajya sabha", "member of parliament"}
    return [
        row for row in positions
        if normalize_name(str(row.get("name") or "")) in accepted_names
        and str(row.get("governance_id") or row.get("appointing_organization_id") or "") == str(rs_governance_id)
    ]


def is_aggregate_state_label(name: str | None) -> bool:
    """Return true for source buckets that are not actual historical geographies."""
    return normalize_name(name or "") in {"other", "others"}


def historical_state_payload(name: str) -> dict[str, Any]:
    """Build a former administrative State record for an unmatched official RS tenure label."""
    return {
        "name": name,
        "slug": slugify(name),
        "type": "state",
        "category": "administrative",
        "status": "former",
        "country_code": "IN",
        "other_names": [],
        "metadata": {
            "official_source": "Digital Sansad",
            "official_source_url": SOURCE_URL,
            "geography_role": "historical_state",
            "source_state_name": name,
        },
    }


def rs_geography_backfill(existing_appointment: dict[str, Any] | None, resolved_geography_id: str | None) -> dict[str, Any] | None:
    """Backfill only a previously empty State geography; never replace an existing choice."""
    if not existing_appointment or not existing_appointment.get("id") or not resolved_geography_id:
        return None
    if existing_appointment.get("geography_id"):
        return None
    return {"id": existing_appointment["id"], "geography_id": resolved_geography_id}


def make_person(member: dict[str, Any], code: str) -> tuple[dict[str, Any] | None, str | None, str | None]:
    original_name = rs_member_name(member)
    if not original_name:
        return None, None, None
    photo = clean(first(member, "photoUrl", "photoURL", "imageUrl", "image_url", "photo", "image", "memberPhoto"))
    if photo and photo.startswith("/"):
        photo = "https://sansad.in" + photo
    adapted = {
        "mpsno": PERSON_SOURCE_PREFIX + code, "fullName": original_name, "photoUrl": photo,
        "birthDate": first(member, "birthDate", "birthdate", "dateOfBirth", "dob"),
        "dateOfDeath": first(member, "dateOfDeath", "deathDate"),
        "gender": first(member, "gender", "sex"),
        "maritalStatus": first(member, "maritalStatus", "marital_status"),
        "qualification": first(member, "qualification", "education"),
        "profession": first(member, "profession", "occupation"),
        "profession2": first(member, "profession2", "otherProfession"),
        "personalPhone": first(member, "personalPhone", "phone", "phoneNumber", "mobile", "mobileNumber", "mobileNo", "contactNumber"),
        "personalEmail": first(member, "personalEmail", "email", "emailAddress", "emailId", "emailID"),
        "state": first(member, "state", "stateName"),
        "party": first(member, "party", "partyName"),
    }
    person = to_person(adapted)
    if person:
        person["metadata"]["official_source"] = "Digital Sansad Rajya Sabha"
        person["metadata"]["official_source_url"] = SOURCE_URL
        person["metadata"].setdefault("source_payloads", {})["rajya_sabha_member"] = member
    return person, original_name, photo


def main() -> int:
    print(
        "This importer is retired for writes. Use scripts/digital_sansad/import_raw_members.py; "
        "mapping, appointments, party links, geography links and photo uploads are separate stages.",
        file=sys.stderr,
    )
    return 2

    # Legacy implementation retained temporarily for reference and helper tests.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Write changes to Supabase; default is dry-run.")
    parser.add_argument("--page-size", type=int, default=DEFAULT_PAGE_SIZE)
    parser.add_argument("--max-pages", type=int, default=100)
    parser.add_argument("--limit-records", type=int, default=None)
    parser.add_argument("--member-id", default=None, help="Select one roster member by mpsno (current API) or legacy mpCode.")
    parser.add_argument("--min-source-records", type=int, default=MIN_SOURCE_RECORDS)
    parser.add_argument("--timeout", type=int, default=60)
    parser.add_argument("--report", default="rajya-sabha-import-report.json")
    args = parser.parse_args()
    if args.page_size < 1 or args.max_pages < 1 or (args.limit_records is not None and args.limit_records < 1):
        parser.error("page size, max pages and sample limit must be positive")
    if args.member_id and args.limit_records is not None:
        parser.error("--member-id cannot be combined with --limit-records")

    supabase_url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
    supabase_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if args.apply and not (supabase_url and supabase_key):
        print("ERROR: --apply requires Supabase URL and service-role key.", file=sys.stderr)
        return 2

    session = make_session()
    try:
        roster, advertised = fetch_sitting_members(session, args.page_size, args.max_pages, args.timeout, args.limit_records)
        if args.member_id:
            roster = [row for row in roster if rs_identity(row) == clean(args.member_id)]
            if len(roster) != 1:
                raise RuntimeError(f"--member-id matched {len(roster)} rows; expected exactly one.")
        if args.limit_records is None and not args.member_id and len(roster) < args.min_source_records:
            raise RuntimeError(f"Only {len(roster)} roster rows returned; minimum expected is {args.min_source_records}.")
    except Exception as exc:
        print(f"ERROR fetching Rajya Sabha roster: {exc}", file=sys.stderr)
        return 1

    members = {rs_identity(row): row for row in roster if rs_identity(row) and rs_member_name(row)}
    rejected = len(roster) - len(members)
    if not members:
        first_row = roster[0] if roster else {}
        structure = {
            key: (sorted(value.keys()) if isinstance(value, dict) else
                  f"list[{len(value)}]" if isinstance(value, list) else type(value).__name__)
            for key, value in first_row.items()
        } if isinstance(first_row, dict) else {"row_type": type(first_row).__name__}
        print(
            "ERROR: no roster rows with a supported member identifier and member name. "
            + json.dumps({
                "roster_rows": len(roster),
                "first_row_keys": sorted(first_row.keys()) if isinstance(first_row, dict) else [],
                "first_row_nested_structure": structure,
            }, ensure_ascii=False),
            file=sys.stderr,
        )
        return 1

    terms_by_code: dict[str, list[dict[str, Any]]] = {}
    term_errors = []
    for index, (code, member) in enumerate(members.items(), start=1):
        try:
            records, _ = fetch_member_terms(session, code, args.timeout)
            terms_by_code[code] = [parse_rs_term(item, member) for item in records]
        except Exception as exc:
            terms_by_code[code] = []
            term_errors.append({"mpCode": code, "member": rs_member_name(member), "error": str(exc)})
        if index == 1 or index % 25 == 0 or index == len(members):
            print(f"Rajya Sabha tenure lookups: {index}/{len(members)}")

    people = {}
    source_names = {}
    photos = {}
    for code, member in members.items():
        person, original, photo = make_person(member, code)
        if person:
            people[code] = person
            source_names[code] = original
            if photo:
                photos[code] = photo

    report = {
        "source": SOURCE_URL, "members_api": MEMBERS_API, "term_api": TERM_API,
        "population_scope": "sitting-members roster and each returned member's term-years history",
        "fetched_roster_rows": len(roster), "advertised_roster_total": advertised,
        "unique_members_with_member_id": len(members), "people_with_usable_names": len(people),
        "rows_without_name_or_member_id": rejected,
        "individual_terms_returned": sum(len(value) for value in terms_by_code.values()),
        "members_without_term_records": [code for code, value in terms_by_code.items() if not value],
        "term_lookup_errors": term_errors,
        "source_names_preserved": len(source_names),
        "names_changed_by_normalization": sum(1 for value in source_names.values() if value != normalize_person_name(value)),
        "historical_coverage_note": "Former members absent from sitting-members are not discovered; historical PDFs are not automatically parsed.",
        "mode": "apply" if args.apply else "dry-run",
        "planned_person_inserts": 0, "planned_person_updates": 0,
        "planned_membership_appointments": 0, "planned_party_appointments": 0,
        "unresolved_states": [], "ambiguous_states": [], "ambiguous_people": [],
        "ambiguous_parties": [], "planned_party_entities": 0,
        "results": {"inserted_people": 0, "updated_people": 0, "appointments_created": 0,
                    "party_appointments_created": 0, "source_names_saved": 0, "errors": []},
    }
    if not (supabase_url and supabase_key):
        report["note"] = "Source-only preview; set Supabase credentials to calculate database matches and appointment plans."
        with open(args.report, "w", encoding="utf-8") as handle:
            json.dump(report, handle, ensure_ascii=False, indent=2)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0

    try:
        existing_people = fetch_existing_people(supabase_url, supabase_key, allow_legacy_schema=not args.apply)
        if args.apply:
            fetch_rest_rows(supabase_url, supabase_key, "person_name", "id", {"limit": "1"})
        geographies = fetch_rest_rows(supabase_url, supabase_key, "geographies",
            "id,name,official_name,slug,other_names,status,type,category")
        state_geographies = [row for row in geographies if normalize_name(str(row.get("type") or "")) in
                             {"state", "union territory", "union_territory", "state ut", "state/ut"}]
        governance = fetch_rest_rows(supabase_url, supabase_key, "governance",
            "id,name,short_name,slug,type,parent_entity_id,metadata,source,source_id")
        positions = fetch_rest_rows(supabase_url, supabase_key, "position",
            "id,name,slug,governance_id,appointing_organization_id,geography_id,metadata")
        appointments = fetch_rest_rows(supabase_url, supabase_key, "position_appointment",
            "id,position_id,person_id,organization_id,term,term_id,status,started_at,ended_at,geography_id,metadata")
    except Exception as exc:
        print(f"ERROR reading Supabase prerequisites: {exc}", file=sys.stderr)
        return 1

    # House datasets intentionally remain separate until the later person-merge
    # exercise. Resolve only this Rajya Sabha source identity; never fall back to
    # a same-name Lok Sabha or manually curated person record.
    by_source = index_rs_people_by_source(existing_people)
    reserved_slugs = {clean(row.get("slug")) for row in existing_people if clean(row.get("slug"))}

    inserts, updates = [], []
    person_id_by_code = {}
    ambiguous_people = []
    for code, incoming in people.items():
        existing = by_source.get(PERSON_SOURCE_PREFIX + code)
        if existing:
            person_id_by_code[code] = str(existing["id"])
            patch = merge_missing(existing, incoming)
            if patch:
                if patch.get("image_url"):
                    photos.setdefault(code, patch.pop("image_url"))
                updates.append((existing, patch))
        else:
            incoming["slug"] = unique_slug(slugify(incoming["name"]), reserved_slugs)
            if incoming.get("image_url"):
                photos.setdefault(code, incoming.pop("image_url"))
            inserts.append(incoming)

    parliament_rows, rs_orgs = find_rs_governance(governance)
    member_positions = find_rs_member_positions(positions, rs_orgs[0]["id"]) if len(rs_orgs) == 1 else []
    position_ambiguous = len(parliament_rows) != 1 or len(rs_orgs) != 1 or len(member_positions) > 1
    member_position = member_positions[0] if len(member_positions) == 1 else None
    parties = [row for row in governance if row.get("type") == "political_party"]
    party_to_create = {}
    party_by_term = {}
    historical_states_to_create = {}
    unresolved_states, ambiguous_states, ambiguous_parties = [], [], []
    candidates = []

    for code, tenure_list in terms_by_code.items():
        member = members[code]
        for tenure in tenure_list:
            state_name = tenure["state_name"]
            geography_id = None
            if tenure["membership_type"] == "elected" and state_name:
                geography_id, state_ambiguous, _ = resolve_geography(state_name, state_geographies)
                if state_ambiguous:
                    ambiguous_states.append({"mpCode": code, "state": state_name})
                elif not geography_id:
                    # Rajya Sabha tenure records are authoritative historical State
                    # evidence. Preserve the named State instead of mapping it to a successor.
                    state_key = normalize_name(state_name)
                    if is_aggregate_state_label(state_name):
                        unresolved_states.append({
                            "mpCode": code, "state": state_name,
                            "reason": "aggregate_source_label_not_a_geography",
                        })
                    else:
                        historical_states_to_create.setdefault(state_key, historical_state_payload(state_name))
            elif tenure["membership_type"] == "elected":
                unresolved_states.append({"mpCode": code, "state": None})
            party = None
            party_ambiguous = False
            party_code = None
            if tenure["party_name"]:
                tenure_party_code = clean(first(tenure.get("source_record") or {}, "partyCode", "party_code"))
                roster_party_name = clean(first(member, "party", "partyName"))
                roster_party_code = clean(first(member, "partyCode", "party_code"))
                # The roster abbreviation is current-only. Reuse it for a historical
                # tenure only when its full party name agrees with that tenure.
                party_code = tenure_party_code or (
                    roster_party_code
                    if roster_party_name
                    and normalize_name(roster_party_name) == normalize_name(tenure["party_name"])
                    else None
                )
                party, is_ambiguous = resolve_party([tenure["party_name"], party_code], parties)
                if is_ambiguous:
                    party_ambiguous = True
                    ambiguous_parties.append({"mpCode": code, "party": tenure["party_name"]})
                elif not party:
                    key = normalize_name(tenure["party_name"])
                    party = party_to_create.setdefault(key, {
                        "name": tenure["party_name"],
                        "short_name": party_code,
                        "slug": slugify(tenure["party_name"]),
                        "type": "political_party", "domain": "politics", "status": "active",
                        "metadata": {
                            "official_source": "Digital Sansad",
                            "official_source_url": SOURCE_URL,
                            "party_name": tenure["party_name"],
                            "source_abbreviations": [party_code] if party_code else [],
                        },
                    })
                if party:
                    party_by_term[(code, tenure["term"])] = party
            candidates.append({
                "mpCode": code, "name": rs_member_name(member), "term": tenure["term"],
                "term_number": tenure["term_number"], "started_at": tenure["started_at"],
                "ended_at": tenure["ended_at"], "status": tenure["status"],
                "state_name": state_name, "geography_id": geography_id,
                "party_code": party_code,
                "membership_type": tenure["membership_type"], "party_name": tenure["party_name"],
                "party": party, "party_ambiguous": party_ambiguous, "reason_and_vacation": tenure["reason_and_vacation"],
                "vacation_date": tenure["vacation_date"],
                "source_record": tenure.get("source_record"),
            })

    existing_appointment_by_key = {
        (str(row.get("position_id")), str(row.get("person_id")), str(row.get("term") or "")): row
        for row in appointments
    }
    existing_keys = set(existing_appointment_by_key)
    # Person and party affiliation imports are independent of the House position.
    # A missing/ambiguous Rajya Sabha position must not block those relationships.
    planned = []
    skipped = []
    if position_ambiguous:
        skipped.append({"reason": "Rajya Sabha membership appointment is pending: could not uniquely identify Parliament of India → Rajya Sabha → Member of Rajya Sabha.",
                        "parliament_matches": len(parliament_rows), "rajya_sabha_matches": len(rs_orgs),
                        "position_matches": len(member_positions)})
    for candidate in candidates:
        if candidate["mpCode"] not in people or any(item.get("mpCode") == candidate["mpCode"] for item in ambiguous_people):
            skipped.append({"mpCode": candidate["mpCode"], "reason": "No safe canonical person match; membership and party affiliation require manual identity review."})
            continue
        planned.append(candidate)

    planned_geography_backfills = []
    if not position_ambiguous and member_position:
        for candidate in planned:
            person_id = person_id_by_code.get(candidate["mpCode"])
            key = (str(member_position["id"]), str(person_id or ""), str(candidate["term"] or ""))
            patch = rs_geography_backfill(
                existing_appointment_by_key.get(key), candidate.get("geography_id")
            )
            if patch:
                planned_geography_backfills.append({**patch, "mpCode": candidate["mpCode"], "term": candidate["term"]})

    report.update({
        "planned_person_inserts": len(inserts), "planned_person_updates": len(updates),
        "ambiguous_people": ambiguous_people,
        "planned_membership_appointments": len(planned) if not position_ambiguous else 0,
        "planned_party_appointments": sum(1 for item in planned if item.get("party") and not item.get("party_ambiguous")),
        "membership_appointments_without_geography": sum(
            1 for item in planned
            if not position_ambiguous and item.get("membership_type") == "elected"
            and not item.get("geography_id")
            and normalize_name(item.get("state_name") or "") not in historical_states_to_create
        ),
        "membership_position_pending": position_ambiguous,
        "planned_geography_backfills": len(planned_geography_backfills),
        "geography_backfills": planned_geography_backfills,
        "unresolved_states": unresolved_states, "ambiguous_states": ambiguous_states,
        "ambiguous_parties": ambiguous_parties, "planned_party_entities": len(party_to_create),
        "planned_historical_state_entities": list(historical_states_to_create.values()),
        "historical_state_entities_to_create": len(historical_states_to_create),
        "position_resolution": {"parliament": len(parliament_rows), "rajya_sabha": len(rs_orgs), "member_position": len(member_positions)},
        "skipped_appointments": skipped,
    })
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not args.apply:
        with open(args.report, "w", encoding="utf-8") as handle:
            json.dump(report, handle, ensure_ascii=False, indent=2)
        return 0

    rest_url = supabase_url.rstrip("/") + "/rest/v1/person"
    governance_url = supabase_url.rstrip("/") + "/rest/v1/governance"
    appointment_url = supabase_url.rstrip("/") + "/rest/v1/position_appointment"
    position_url = supabase_url.rstrip("/") + "/rest/v1/position"
    try:
        # Create former State entities only after explicit --apply. Recheck the
        # latest geography snapshot so reruns never create duplicates.
        for state in historical_states_to_create.values():
            current_states = fetch_rest_rows(
                supabase_url, supabase_key, "geographies",
                "id,name,official_name,slug,other_names,status,type,category",
                {"type": "eq.state"},
            )
            existing_state_id, state_ambiguous, _ = resolve_geography(state["name"], current_states)
            if state_ambiguous:
                raise RuntimeError(f"Historical State {state['name']!r} became ambiguous before insert.")
            if existing_state_id:
                state["id"] = existing_state_id
            else:
                result = supabase_request(
                    "POST", supabase_url.rstrip("/") + "/rest/v1/geographies",
                    supabase_key, json=state, headers={"Prefer": "return=representation"},
                ).json()
                if not isinstance(result, list) or not result or not result[0].get("id"):
                    raise RuntimeError(f"Could not create historical State {state['name']!r}.")
                state["id"] = result[0]["id"]
            for candidate in candidates:
                if normalize_name(candidate.get("state_name") or "") == normalize_name(state["name"]):
                    candidate["geography_id"] = state["id"]
            state_geographies.append({**state, "id": state["id"]})

        # Create missing parties only after an explicit --apply, rechecking name and abbreviation.
        for party in party_to_create.values():
            current = fetch_rest_rows(supabase_url, supabase_key, "governance",
                "id,name,short_name,slug,type,metadata,source,source_id", {"type": "eq.political_party"})
            match, ambiguous = resolve_party([party["name"], party.get("short_name")], current)
            if ambiguous:
                raise RuntimeError(f"Party {party['name']!r} became ambiguous.")
            if match:
                party["id"] = match["id"]
            else:
                result = supabase_request("POST", governance_url, supabase_key, json=party,
                    headers={"Prefer": "return=representation"}).json()
                if not isinstance(result, list) or not result or not result[0].get("id"):
                    raise RuntimeError(f"Could not resolve created party {party['name']!r}.")
                party["id"] = result[0]["id"]
            parties.append(party)

        party_ids = {}
        for party in parties:
            if party.get("type") == "political_party" and party.get("id"):
                for label in (party.get("name"), party.get("short_name"), str(party.get("slug") or "").replace("-", " ")):
                    if clean(label):
                        party_ids[normalize_name(str(label))] = str(party["id"])
        # Keep each tenure's source full name as an alias for the resolved party,
        # including when the match was established through an abbreviation.
        for candidate in candidates:
            resolved_party = candidate.get("party")
            if isinstance(resolved_party, dict) and resolved_party.get("id") and clean(candidate.get("party_name")):
                party_ids[normalize_name(candidate["party_name"])] = str(resolved_party["id"])

        for batch in group_rows_by_insert_shape(inserts):
            for offset in range(0, len(batch), 100):
                chunk = batch[offset:offset + 100]
                supabase_request("POST", rest_url, supabase_key, json=chunk, headers={"Prefer": "return=minimal"})
                report["results"]["inserted_people"] += len(chunk)
        for existing, patch in updates:
            supabase_request("PATCH", rest_url, supabase_key, params={"id": f"eq.{existing['id']}"},
                json=patch, headers={"Prefer": "return=minimal"})
            report["results"]["updated_people"] += 1

        refreshed = fetch_existing_people(supabase_url, supabase_key)
        people_by_source = index_rs_people_by_source(refreshed)
        for code in people:
            person = people_by_source.get(PERSON_SOURCE_PREFIX + code)
            if person:
                person_id_by_code[code] = str(person["id"])

        name_rows = []
        for code, original in source_names.items():
            if code in person_id_by_code:
                normalized = normalize_person_name(original)
                name_rows.append({
                    "person_id": person_id_by_code[code], "source": SOURCE_NAME, "source_id": code,
                    "source_name": original, "normalized_name": normalized,
                    "normalized_key": person_name_key(normalized), "name_type": "official",
                })
        if name_rows:
            supabase_request("POST", supabase_url.rstrip("/") + "/rest/v1/person_name", supabase_key,
                params={"on_conflict": "source,source_id,source_name"}, json=name_rows,
                headers={"Prefer": "resolution=merge-duplicates,return=minimal"})
            report["results"]["source_names_saved"] = len(name_rows)

        if planned and not position_ambiguous and not member_position:
            result = supabase_request("POST", position_url, supabase_key, json={
                "name": "Member of Rajya Sabha", "slug": "member-of-rajya-sabha",
                "governance_id": rs_orgs[0]["id"],
                "metadata": {"official_source": "Digital Sansad", "position_scope": "Rajya Sabha member"},
            }, headers={"Prefer": "return=representation"}).json()
            if not isinstance(result, list) or not result or not result[0].get("id"):
                raise RuntimeError("Could not resolve Member of Rajya Sabha position.")
            member_position = result[0]

        party_positions = {}
        for candidate in planned:
            person_id = person_id_by_code.get(candidate["mpCode"])
            if not person_id:
                report["results"]["errors"].append({"operation": "resolve_person", "mpCode": candidate["mpCode"]})
                continue
            if not position_ambiguous and member_position:
                key = (str(member_position["id"]), person_id, candidate["term"])
                if key not in existing_keys:
                    payload = {
                        "position_id": member_position["id"], "person_id": person_id,
                        "organization_id": rs_orgs[0]["id"], "geography_id": candidate["geography_id"],
                        "term": candidate["term"], "term_id": None, "status": candidate["status"],
                        "started_at": candidate["started_at"], "ended_at": candidate["ended_at"],
                        "metadata": {
                            "official_source": "Digital Sansad", "source_url": SOURCE_URL,
                            "mpCode": candidate["mpCode"], "membership_type": candidate["membership_type"],
                            "term_number": candidate["term_number"], "reason_and_vacation": candidate["reason_and_vacation"],
                            "vacation_date": candidate["vacation_date"], "state_source_name": candidate["state_name"],
                            "source_record": candidate.get("source_record"),
                        },
                    }
                    supabase_request("POST", appointment_url, supabase_key, json=payload, headers={"Prefer": "return=minimal"})
                    existing_keys.add(key)
                    report["results"]["appointments_created"] += 1
                else:
                    existing_appointment = existing_appointment_by_key.get(key)
                    geography_patch = rs_geography_backfill(existing_appointment, candidate.get("geography_id"))
                    if geography_patch:
                        supabase_request(
                            "PATCH", appointment_url, supabase_key,
                            params={"id": f"eq.{geography_patch['id']}"},
                            json={"geography_id": geography_patch["geography_id"]},
                            headers={"Prefer": "return=minimal"},
                        )
                        existing_appointment["geography_id"] = geography_patch["geography_id"]
                        report["results"].setdefault("geography_backfills", 0)
                        report["results"]["geography_backfills"] += 1

            if candidate.get("party_ambiguous"):
                continue
            party_id = party_ids.get(normalize_name(candidate.get("party_name") or ""))
            if not party_id:
                continue
            party_position = party_positions.get(party_id)
            if not party_position:
                matches = [row for row in positions
                           if (row.get("governance_id") or row.get("appointing_organization_id")) == party_id
                           and normalize_name(str(row.get("name") or "")) in {"member", "party member"}]
                if len(matches) > 1:
                    report["results"]["errors"].append({"operation": "resolve_party_position", "party": candidate["party_name"]})
                    continue
                if matches:
                    party_position = matches[0]
                else:
                    result = supabase_request("POST", position_url, supabase_key, json={
                        "name": "Member", "slug": "member", "governance_id": party_id,
                        "metadata": {"official_source": "Digital Sansad", "position_scope": "political party membership"},
                    }, headers={"Prefer": "return=representation"}).json()
                    if not isinstance(result, list) or not result or not result[0].get("id"):
                        raise RuntimeError(f"Could not resolve Member position for party {candidate['party_name']!r}.")
                    party_position = result[0]
                    positions.append(party_position)
                party_positions[party_id] = party_position

            party_key = (str(party_position["id"]), person_id, candidate["term"])
            if party_key in existing_keys:
                continue
            supabase_request("POST", appointment_url, supabase_key, json={
                "position_id": party_position["id"], "person_id": person_id, "organization_id": party_id,
                "term": candidate["term"], "term_id": None, "status": candidate["status"],
                "started_at": candidate["started_at"], "ended_at": candidate["ended_at"],
                "metadata": {"official_source": "Digital Sansad", "source_url": SOURCE_URL,
                             "mpCode": candidate["mpCode"], "relationship": "party affiliation",
                             "membership_type": candidate["membership_type"], "term_number": candidate["term_number"],
                             "source_record": candidate.get("source_record")},
            }, headers={"Prefer": "return=minimal"})
            existing_keys.add(party_key)
            report["results"]["party_appointments_created"] += 1

        # Profile photos are copied only after people and their UUIDs are known.
        for code, source_url in photos.items():
            person = people_by_source.get(PERSON_SOURCE_PREFIX + code)
            if person is None:
                matches = people_by_name.get(person_name_key(people[code]["name"]), [])
                person = matches[0] if len(matches) == 1 else None
            if not person or not should_upload_source_photo(person, source_url):
                continue
            uploaded = upload_member_photo(supabase_url, supabase_key, source_url, str(person["id"]), code, person.get("name") or "member")
            if uploaded:
                supabase_request("PATCH", rest_url, supabase_key, params={"id": f"eq.{person['id']}"},
                    json={"image_url": uploaded}, headers={"Prefer": "return=minimal"})
            else:
                report["results"]["errors"].append({"operation": "upload_photo", "mpCode": code})
    except Exception as exc:
        report["results"]["errors"].append({"operation": "apply", "error": str(exc)})

    with open(args.report, "w", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)
    print(f"Report written to {args.report}")
    return 1 if report["results"]["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
