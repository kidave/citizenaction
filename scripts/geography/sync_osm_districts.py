#!/usr/bin/env python3
"""Validate and incrementally sync OSM admin_level=5 district boundaries."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

import requests
from shapely.geometry import GeometryCollection, MultiPolygon, Polygon, mapping, shape
from shapely.ops import polygonize, unary_union
from shapely.validation import make_valid

RPC_NAME = "sync_osm_districts"
DEFAULT_BATCH_SIZE = 10
TIMEOUT_SECONDS = 120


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
    if not isinstance(geometry_data, dict):
        raise ValueError("Feature has no geometry object.")

    raw_geometry = shape(geometry_data)
    if isinstance(raw_geometry, (Polygon, MultiPolygon)):
        candidate = raw_geometry
    elif geometry_data.get("type") == "MultiLineString":
        # OSM relations expose member ways, not a ready-made polygon. Node and
        # polygonize the linework, then dissolve internal district boundaries.
        noded_lines = unary_union(raw_geometry)
        faces = list(polygonize(noded_lines))
        if not faces:
            raise ValueError("OSM relation linework did not form closed polygon rings.")
        candidate = unary_union(faces)
    else:
        raise ValueError(f"Unsupported OSM geometry type: {geometry_data.get('type')}")

    if not candidate.is_valid:
        candidate = make_valid(candidate)
    parts = [part for part in polygonal_parts(candidate) if not part.is_empty and part.area > 0]
    if not parts:
        raise ValueError("OSM relation produced no non-empty polygon components.")

    result = MultiPolygon(parts)
    if not result.is_valid:
        result = make_valid(result)
        parts = [part for part in polygonal_parts(result) if not part.is_empty and part.area > 0]
        result = MultiPolygon(parts)
    if result.is_empty or not result.is_valid:
        raise ValueError("OSM district geometry is empty or invalid after polygon reconstruction.")
    return result


def load_features(path: Path) -> list[dict[str, Any]]:
    with path.open(encoding="utf-8") as source:
        collection = json.load(source)
    if not isinstance(collection, dict) or collection.get("type") != "FeatureCollection":
        raise ValueError("OSM artifact is not a GeoJSON FeatureCollection.")

    prepared: list[dict[str, Any]] = []
    seen: set[str] = set()
    for index, feature in enumerate(collection.get("features") or []):
        if not isinstance(feature, dict) or feature.get("type") != "Feature":
            raise ValueError(f"Artifact item {index} is not a GeoJSON Feature.")
        properties = feature.get("properties") or {}
        source_id = str(properties.get("source_id") or "").strip()
        if properties.get("source") != "openstreetmap" or properties.get("source_type") != "relation":
            raise ValueError(f"Feature {index} does not use canonical OSM source identity.")
        if not source_id.isdigit():
            raise ValueError(f"Feature {index} has an invalid OSM source_id: {source_id!r}.")
        if source_id in seen:
            raise ValueError(f"Duplicate OSM relation source_id: {source_id}.")
        seen.add(source_id)
        if str(properties.get("admin_level")) != "5":
            raise ValueError(f"OSM relation {source_id} is not admin_level=5.")
        if not properties.get("name"):
            raise ValueError(f"OSM relation {source_id} has no name.")
        if not str(properties.get("state_source_id") or "").isdigit():
            raise ValueError(f"OSM relation {source_id} has no valid parent state relation ID.")

        geometry = build_multipolygon(feature)
        normalized_properties = {
            "source": "openstreetmap",
            "source_type": "relation",
            "source_id": source_id,
            "state_source_id": str(properties["state_source_id"]),
            "name": properties["name"],
            "official_name": properties.get("official_name"),
            "admin_level": 5,
            "code": properties.get("code"),
            "source_url": properties.get("source_url"),
            "metadata": properties.get("metadata") if isinstance(properties.get("metadata"), dict) else {},
            "center": properties.get("center"),
        }
        prepared.append({
            "type": "Feature",
            "id": f"relation/{source_id}",
            "geometry": mapping(geometry),
            "properties": normalized_properties,
        })
    return prepared


def sync_batch(
    session: requests.Session,
    rpc_url: str,
    headers: dict[str, str],
    features: list[dict[str, Any]],
) -> dict[str, int]:
    response = session.post(
        rpc_url,
        headers=headers,
        json={"p_features": features},
        timeout=TIMEOUT_SECONDS,
    )
    response.raise_for_status()
    result = response.json()
    if not isinstance(result, dict):
        raise RuntimeError("OSM sync RPC returned an unexpected response.")
    expected = {"received", "inserted", "updated", "unchanged"}
    if not expected.issubset(result):
        raise RuntimeError(f"OSM sync RPC response is missing counters: {result}")
    if int(result["received"]) != len(features):
        raise RuntimeError(
            f"OSM sync RPC acknowledged {result['received']} of {len(features)} features."
        )
    return {key: int(result[key]) for key in expected}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifact", required=True, help="OSM district boundary FeatureCollection.")
    parser.add_argument("--apply", action="store_true", help="Write new/changed boundaries to Supabase.")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument("--report", default="osm-district-sync-report.json")
    args = parser.parse_args()
    if not 1 <= args.batch_size <= 25:
        parser.error("--batch-size must be between 1 and 25.")

    report: dict[str, Any] = {
        "artifact": args.artifact,
        "mode": "apply" if args.apply else "dry-run",
        "features_validated": 0,
        "inserted": 0,
        "updated": 0,
        "unchanged": 0,
        "batches": 0,
        "errors": [],
    }
    try:
        artifact = Path(args.artifact)
        if not artifact.is_file():
            raise FileNotFoundError(f"OSM boundary artifact not found: {artifact}")
        features = load_features(artifact)
        report["features_validated"] = len(features)
        if not features:
            print("No new or changed OSM district boundaries were found. No Supabase writes are required.")
            return 0
        print(f"Validated {len(features):,} unique OSM district relations and reconstructed valid MultiPolygons.")

        if not args.apply:
            print("Dry run only. No Supabase data was changed.")
            return 0

        base_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
        service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        if not base_url or not service_key:
            raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required with --apply.")

        rpc_url = f"{base_url}/rest/v1/rpc/{RPC_NAME}"
        headers = {
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        with requests.Session() as session:
            for offset in range(0, len(features), args.batch_size):
                batch = features[offset:offset + args.batch_size]
                result = sync_batch(session, rpc_url, headers, batch)
                for key in ("inserted", "updated", "unchanged"):
                    report[key] += result[key]
                report["batches"] += 1
                print(
                    f"Batch {report['batches']}: received={result['received']}, "
                    f"inserted={result['inserted']}, updated={result['updated']}, "
                    f"unchanged={result['unchanged']}"
                )

        if report["inserted"] + report["updated"] + report["unchanged"] != report["features_validated"]:
            raise RuntimeError("Final sync counters do not equal the number of validated features.")
        print(
            f"OSM district sync completed: {report['inserted']} inserted, "
            f"{report['updated']} updated, {report['unchanged']} unchanged."
        )
        return 0
    except Exception as error:
        report["errors"].append(str(error))
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    finally:
        Path(args.report).write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    raise SystemExit(main())
