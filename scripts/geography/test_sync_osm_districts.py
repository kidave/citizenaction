"""Offline tests for OSM delta validation and polygon reconstruction."""

import json
import tempfile
import unittest
from pathlib import Path

from scripts.geography.sync_osm_districts import load_features


def feature(source_id="123", source="openstreetmap"):
    # Closed square represented as relation member ways.
    return {
        "type": "Feature",
        "id": f"relation/{source_id}",
        "geometry": {
            "type": "MultiLineString",
            "coordinates": [
                [[72.0, 19.0], [73.0, 19.0]],
                [[73.0, 19.0], [73.0, 20.0]],
                [[73.0, 20.0], [72.0, 20.0]],
                [[72.0, 20.0], [72.0, 19.0]],
            ],
        },
        "properties": {
            "source": source,
            "source_type": "relation",
            "source_id": source_id,
            "state_source_id": "456",
            "name": "Example District",
            "official_name": None,
            "admin_level": 5,
            "code": "1234",
            "source_url": "https://www.openstreetmap.org/relation/123",
            "metadata": {"osm_version": 4, "osm_timestamp": "2026-12-01T00:00:00Z"},
            "center": {"lat": 19.5, "lon": 72.5},
        },
    }


class OsmDistrictSyncTests(unittest.TestCase):
    def load(self, features):
        temporary = tempfile.NamedTemporaryFile(mode="w", suffix=".geojson", delete=False, encoding="utf-8")
        try:
            json.dump({"type": "FeatureCollection", "features": features}, temporary)
            temporary.close()
            return load_features(Path(temporary.name))
        finally:
            Path(temporary.name).unlink(missing_ok=True)

    def test_reconstructs_canonical_osm_feature_as_multipolygon(self):
        rows = self.load([feature()])
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["properties"]["source"], "openstreetmap")
        self.assertEqual(rows[0]["properties"]["source_type"], "relation")
        self.assertEqual(rows[0]["properties"]["source_id"], "123")
        self.assertEqual(rows[0]["geometry"]["type"], "MultiPolygon")

    def test_rejects_legacy_osm_identity(self):
        legacy = feature()
        legacy["properties"].pop("source")
        legacy["properties"]["osm_type"] = "relation"
        with self.assertRaisesRegex(ValueError, "canonical OSM source identity"):
            self.load([legacy])

    def test_rejects_duplicate_osm_relation_ids(self):
        with self.assertRaisesRegex(ValueError, "Duplicate OSM relation"):
            self.load([feature("123"), feature("123")])

    def test_empty_delta_is_valid(self):
        self.assertEqual(self.load([]), [])


if __name__ == "__main__":
    unittest.main()
