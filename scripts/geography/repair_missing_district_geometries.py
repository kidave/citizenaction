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
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests
from shapely.geometry import GeometryCollection, MultiPolygon, Polygon, shape
from shapely.ops import polygonize_full, unary_union
from shapely.validation import make_valid

PAGE_SIZE = 1000
MAX_WORKERS = 4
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


def api_get(session: requests.Session, url: str, headers: dict[str, str], params: dict[str, str]) -> Any:
    response = session.get(url, headers=headers, params=params, timeout=TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.json()


def fetch_missing_districts(session: requests.Session, base_url: str, headers: dict[str, str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        page = api_get(
            session,
            f"{base_url}/rest/v1/geographies",
            headers,
            {
                "select": "id,osm_id,name,parent_id,geography_type",
                "geography_type": "eq.district",
                "geom": "is.null",
                "order": "osm_id.asc",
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
        page = api_get(
            session,
            f"{base_url}/rest/v1/geographies",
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

    linework = shape(geometry_data)
    noded_linework = unary_union(linework)
    polygonized, cuts, dangles, invalid = polygonize_full(noded_linework)

    if not cuts.is_empty or not dangles.is_empty or not invalid.is_empty:
        raise ValueError(
            "OSM relation linework is incomplete: "
            f"cuts={cuts.length:.8f}, dangles={dangles.length:.8f}, invalid={invalid.length:.8f}"
        )

    faces = list(polygonized.geoms)
    if not faces:
        raise ValueError("OSM relation linework did not form any polygon.")

    merged = unary_union(faces)
    if not merged.is_valid:
        merged = make_valid(merged)
    parts = [part for part in polygonal_parts(merged) if not part.is_empty and part.area > 0]
    if not parts:
        raise ValueError("Polygonization produced no non-empty polygonal components.")

    result = MultiPolygon(parts) if len(parts) > 1 else MultiPolygon([parts[0]])
    if not result.is_valid:
        result = make_valid(result)
        parts = [part for part in polygonal_parts(result) if not part.is_empty and part.area > 0]
        result = MultiPolygon(parts) if len(parts) > 1 else MultiPolygon([parts[0]]) if parts else None
    if result is None or result.is_empty or not result.is_valid:
        raise ValueError("Reconstructed district geometry is empty or invalid.")
    return result


def load_artifact(path: Path) -> dict[int, dict[str, Any]]:
    with path.open(encoding="utf-8") as source:
        collection = json.load(source)
    if collection.get("type") != "FeatureCollection":
        raise ValueError("OSM artifact is not a GeoJSON FeatureCollection.")

    features: dict[int, dict[str, Any]] = {}
    for feature in collection.get("features", []):
        properties = feature.get("properties") or {}
        raw_id = properties.get("osm_id")
        if raw_id is None:
            continue
        osm_id = int(raw_id)
        if osm_id in features:
            raise ValueError(f"Duplicate OSM relation ID in artifact: {osm_id}")
        if properties.get("osm_type") != "relation" or int(properties.get("admin_level") or 0) != 5:
            continue
        features[osm_id] = feature
    return features


def prepare_updates(
    rows: list[dict[str, Any]],
    features: dict[int, dict[str, Any]],
    parent_names: dict[str, str],
) -> list[tuple[dict[str, Any], str]]:
    missing_ids = [int(row["osm_id"]) for row in rows if row.get("osm_id") is not None]
    absent = sorted(set(missing_ids) - set(features))
    if absent:
        raise ValueError(f"OSM artifact is missing {len(absent)} required relation IDs: {absent[:20]}")

    updates: list[tuple[dict[str, Any], str]] = []
    for row in rows:
        if row.get("geography_type") != "district" or row.get("osm_id") is None:
            raise ValueError(f"Unexpected row returned by missing-district query: {row.get('id')}")
        feature = features[int(row["osm_id"])]
        properties = feature.get("properties") or {}
        parent_name = parent_names.get(row.get("parent_id"))
        artifact_state = properties.get("state_name")
        if not parent_name:
            raise ValueError(f"Missing state parent for district {row['name']} ({row['osm_id']}).")
        if normalized_name(parent_name) != normalized_name(artifact_state):
            raise ValueError(
                f"State mismatch for {row['name']} ({row['osm_id']}): "
                f"database parent={parent_name!r}, OSM artifact={artifact_state!r}"
            )
        geometry = build_multipolygon(feature)
        ewkt = "SRID=4326;" + geometry.wkt
        updates.append((row, ewkt))
    return updates


def patch_geometry(
    session: requests.Session,
    base_url: str,
    headers: dict[str, str],
    row: dict[str, Any],
    ewkt: str,
) -> dict[str, Any]:
    response = session.patch(
        f"{base_url}/rest/v1/geographies",
        params={"id": f"eq.{row['id']}", "geom": "is.null"},
        headers={**headers, "Prefer": "return=representation"},
        json={"geom": ewkt},
        timeout=TIMEOUT_SECONDS,
    )
    response.raise_for_status()
    updated = response.json()
    if len(updated) != 1:
        raise RuntimeError(
            f"Expected to update exactly one null-geometry row for {row['name']} "
            f"({row['osm_id']}), got {len(updated)}."
        )
    return {"id": row["id"], "osm_id": row["osm_id"], "name": row["name"]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--artifact",
        default="artifacts/osm-districts/india-osm-district-boundaries.geojson",
        help="Path to the OSM district boundary GeoJSON extracted from the Actions artifact.",
    )
    parser.add_argument("--dry-run", action="store_true", help="Validate and report without writing to Supabase.")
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
                print("No district geometries are missing; nothing to repair.")
                report["remaining_missing"] = 0
                return 0

            parent_names = fetch_parent_names(session, base_url, headers, rows)
            updates = prepare_updates(rows, features, parent_names)
            report["prepared"] = len(updates)
            print(f"Validated {len(updates)} missing district geometries from {len(features)} OSM relations.")

            if args.dry_run:
                print("Dry run: no Supabase rows were changed.")
                report["remaining_missing"] = len(rows)
                return 0

            completed: list[dict[str, Any]] = []
            failures: list[str] = []
            with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
                futures = {
                    executor.submit(patch_geometry, session, base_url, headers, row, ewkt): row
                    for row, ewkt in updates
                }
                for future in as_completed(futures):
                    row = futures[future]
                    try:
                        completed.append(future.result())
                    except Exception as error:
                        failures.append(f"{row['name']} ({row['osm_id']}): {error}")

            report["updated"] = len(completed)
            report["updated_districts"] = sorted(completed, key=lambda item: int(item["osm_id"]))
            if failures:
                report["failures"] = failures
                raise RuntimeError(f"{len(failures)} district geometry updates failed: {'; '.join(failures[:10])}")

            remaining = fetch_missing_districts(session, base_url, headers)
            report["remaining_missing"] = len(remaining)
            if remaining:
                sample = [f"{row['name']} ({row['osm_id']})" for row in remaining[:20]]
                raise RuntimeError(f"Districts still missing geometry after repair: {sample}")

        print(f"Successfully repaired {report['updated']} district geometries.")
        print("Verification passed: no district rows remain with null geometry.")
        return 0
    except Exception as error:
        report["error"] = str(error)
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    finally:
        Path(args.report).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(main())
