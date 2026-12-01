#!/usr/bin/env python3
"""Repair missing district polygons from a trusted OSM boundary artifact."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

import requests
from shapely.geometry import GeometryCollection, MultiPolygon, Polygon, shape
from shapely.ops import polygonize, unary_union
from shapely.validation import make_valid

PAGE_SIZE = 1000
TIMEOUT_SECONDS = 90


def require_environment() -> tuple[str, str]:
    base_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not base_url or not service_key:
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.")
    return base_url, service_key


def api_headers(service_key: str) -> dict[str, str]:
    return {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }


def fetch_rows(
    session: requests.Session,
    url: str,
    headers: dict[str, str],
    params: dict[str, str],
) -> list[dict[str, Any]]:
    response = session.get(url, headers=headers, params=params, timeout=TIMEOUT_SECONDS)
    response.raise_for_status()
    result = response.json()
    if not isinstance(result, list):
        raise RuntimeError("Unexpected Supabase REST response; expected a row array.")
    return result


def fetch_missing_districts(session: requests.Session, base_url: str, headers: dict[str, str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        page = fetch_rows(
            session,
            f"{base_url}/rest/v1/geography_boundary",
            headers,
            {
                "select": "id,source_id,name,parent_id,type",
                "type": "eq.district",
                "geom": "is.null",
                "order": "source_id.asc",
                "limit": str(PAGE_SIZE),
                "offset": str(offset),
            },
        )
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            return rows
        offset += PAGE_SIZE


def fetch_parent_names(
    session: requests.Session,
    base_url: str,
    headers: dict[str, str],
    rows: list[dict[str, Any]],
) -> dict[str, str]:
    parent_ids = sorted({row["parent_id"] for row in rows if row.get("parent_id")})
    names: dict[str, str] = {}
    for start in range(0, len(parent_ids), 100):
        batch = parent_ids[start : start + 100]
        page = fetch_rows(
            session,
            f"{base_url}/rest/v1/geography_boundary",
            headers,
            {"select": "id,name", "id": f"in.({','.join(batch)})", "limit": "100"},
        )
        names.update({row["id"]: row["name"] for row in page})
    return names


def normalized_name(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (value or "").casefold())


def polygonal_parts(geometry: Any) -> list[Polygon]:
    if isinstance(geometry, Polygon):
        return [geometry]
    if isinstance(geometry, MultiPolygon):
        return list(geometry.geoms)
    if isinstance(geometry, GeometryCollection):
        parts: list[Polygon] = []
        for item in geometry.geoms:
            parts.extend(polygonal_parts(item))
        return parts
    return []


def build_multipolygon(feature: dict[str, Any]) -> MultiPolygon:
    geometry_data = feature.get("geometry")
    if not isinstance(geometry_data, dict) or geometry_data.get("type") != "MultiLineString":
        raise ValueError("Expected OSM relation member ways as MultiLineString.")

    raw_lines = shape(geometry_data)
    # OSM relations frequently contain nested rings and shared member ways.
    # Node all segments, polygonize closed faces, then dissolve internal
    # boundaries so the stored result is a single district outline.
    noded_lines = unary_union(raw_lines)
    faces = list(polygonize(noded_lines))
    if not faces:
        raise ValueError("OSM relation linework did not form any closed polygon rings.")

    merged = unary_union(faces)
    if not merged.is_valid:
        merged = make_valid(merged)

    parts = [part for part in polygonal_parts(merged) if not part.is_empty and part.area > 0]
    if not parts:
        raise ValueError("Polygonization produced no non-empty polygonal components.")

    result = MultiPolygon(parts)
    if not result.is_valid:
        valid = make_valid(result)
        parts = [part for part in polygonal_parts(valid) if not part.is_empty and part.area > 0]
        if not parts:
            raise ValueError("Reconstructed geometry could not be repaired into polygons.")
        result = MultiPolygon(parts)

    if result.is_empty or not result.is_valid:
        raise ValueError("Reconstructed district MultiPolygon is empty or invalid.")
    return result


def load_artifact(path: Path) -> dict[int, dict[str, Any]]:
    with path.open(encoding="utf-8") as source:
        collection = json.load(source)
    if collection.get("type") != "FeatureCollection":
        raise ValueError("OSM artifact is not a GeoJSON FeatureCollection.")

    features: dict[int, dict[str, Any]] = {}
    for feature in collection.get("features", []):
        properties = feature.get("properties") or {}
        raw_id = properties.get("source_id")
        if raw_id is None:
            continue
        if properties.get("source_type") != "relation" or int(properties.get("admin_level") or 0) != 5:
            continue
        osm_id = int(raw_id)
        if osm_id in features:
            raise ValueError(f"Duplicate OSM relation ID in artifact: {osm_id}")
        features[osm_id] = feature
    return features


def prepare_updates(
    rows: list[dict[str, Any]],
    features: dict[int, dict[str, Any]],
    parent_names: dict[str, str],
) -> list[tuple[dict[str, Any], str]]:
    ids = [int(row["source_id"]) for row in rows if row.get("source_id") is not None]
    if len(ids) != len(rows):
        raise ValueError("One or more missing-geometry district rows has no OSM relation ID.")
    if len(set(ids)) != len(ids):
        raise ValueError("Supabase returned duplicate OSM relation IDs among missing districts.")

    absent = sorted(set(ids) - set(features))
    if absent:
        raise ValueError(f"OSM artifact is missing {len(absent)} required relation IDs: {absent[:20]}")

    prepared: list[tuple[dict[str, Any], str]] = []
    for row in rows:
        if row.get("type") != "district":
            raise ValueError(f"Unexpected row type: {row.get('type')!r}")
        feature = features[int(row["source_id"])]
        props = feature.get("properties") or {}
        parent_name = parent_names.get(row.get("parent_id"))
        state_name = props.get("state_name")
        if not parent_name:
            raise ValueError(f"Missing state parent for {row['name']} ({row['source_id']}).")
        if normalized_name(parent_name) != normalized_name(state_name):
            raise ValueError(
                f"State mismatch for {row['name']} ({row['source_id']}): "
                f"Supabase parent={parent_name!r}; artifact state={state_name!r}"
            )

        geometry = build_multipolygon(feature)
        ewkt = "SRID=4326;" + geometry.wkt
        prepared.append((row, ewkt))
    return prepared


def patch_geometry(
    session: requests.Session,
    base_url: str,
    headers: dict[str, str],
    row: dict[str, Any],
    ewkt: str,
) -> dict[str, Any]:
    response = session.patch(
        f"{base_url}/rest/v1/geography_boundary",
        params={"id": f"eq.{row['id']}", "geom": "is.null"},
        headers={**headers, "Prefer": "return=representation"},
        json={"geom": ewkt},
        timeout=TIMEOUT_SECONDS,
    )
    response.raise_for_status()
    updated = response.json()
    if len(updated) != 1 or updated[0].get("id") != row["id"]:
        raise RuntimeError(
            f"Expected exactly one update of district {row['name']} ({row['source_id']}); "
            f"received {len(updated)} rows."
        )
    return {"id": row["id"], "source_id": row["source_id"], "name": row["name"]}


def verify_geometry(
    session: requests.Session,
    base_url: str,
    headers: dict[str, str],
) -> dict[str, int]:
    response = session.post(
        f"{base_url}/rest/v1/rpc/verify_district_geometry_repair",
        headers=headers,
        json={},
        timeout=TIMEOUT_SECONDS,
    )
    if response.status_code == 404:
        raise RuntimeError("Verification RPC is not installed. Run the included SQL verification first.")
    response.raise_for_status()
    result = response.json()
    if not isinstance(result, dict):
        raise RuntimeError("Verification RPC returned an unexpected response.")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifact", required=True)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--report", default="district-geometry-repair-report.json")
    args = parser.parse_args()

    report: dict[str, Any] = {
        "artifact": args.artifact,
        "dry_run": args.dry_run,
        "missing_before": None,
        "prepared": 0,
        "updated": 0,
        "remaining_missing": None,
        "updated_districts": [],
    }

    try:
        artifact_path = Path(args.artifact)
        if not artifact_path.is_file():
            raise FileNotFoundError(f"OSM geometry artifact not found: {artifact_path}")
        features = load_artifact(artifact_path)
        base_url, service_key = require_environment()
        headers = api_headers(service_key)

        with requests.Session() as session:
            rows = fetch_missing_districts(session, base_url, headers)
            report["missing_before"] = len(rows)
            if not rows:
                report["remaining_missing"] = 0
                print("No district geometries are missing.")
                return 0

            parent_names = fetch_parent_names(session, base_url, headers, rows)
            prepared = prepare_updates(rows, features, parent_names)
            report["prepared"] = len(prepared)
            print(f"Validated {len(prepared)} district geometries against artifact ({len(features)} OSM relations).")

            if args.dry_run:
                report["remaining_missing"] = len(rows)
                print("Dry run completed. No Supabase data was changed.")
                return 0

            updated: list[dict[str, Any]] = []
            failures: list[str] = []
            # Sequential updates avoid sharing one requests.Session across threads and
            # make each row's conditional null-geometry write easy to audit.
            for row, ewkt in prepared:
                try:
                    updated.append(patch_geometry(session, base_url, headers, row, ewkt))
                except Exception as error:
                    failures.append(f"{row['name']} ({row['source_id']}): {error}")
            report["updated"] = len(updated)
            report["updated_districts"] = updated
            if failures:
                report["failures"] = failures
                raise RuntimeError(f"{len(failures)} geometry updates failed: {'; '.join(failures[:10])}")

            remaining = fetch_missing_districts(session, base_url, headers)
            report["remaining_missing"] = len(remaining)
            if remaining:
                sample = [f"{row['name']} ({row['source_id']})" for row in remaining[:20]]
                raise RuntimeError(f"District geometry still missing after repair: {sample}")

        print(f"Updated {report['updated']} district geometries; null-geometry verification passed.")
        return 0
    except Exception as error:
        report["error"] = str(error)
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    finally:
        Path(args.report).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(main())
