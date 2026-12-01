"""Offline regression tests for the canonical GeoJSON exporter."""

import unittest

from scripts.geography.export_geojson import validate_feature, ALLOWED_PROPERTY_KEYS


def make_feature(source="openstreetmap", source_type="relation", source_id="123"):
    properties = {key: None for key in ALLOWED_PROPERTY_KEYS}
    properties.update({
        "id": "geo-1",
        "name": "Example District",
        "type": "district",
        "source": source,
        "source_type": source_type,
        "source_id": source_id,
        "status": "active",
        "code": "123",
    })
    properties = {key: value for key, value in properties.items() if value is not None}
    return {
        "type": "Feature",
        "id": "geo-1",
        "geometry": {"type": "MultiPolygon", "coordinates": []},
        "properties": properties,
    }


class GeographyExporterTests(unittest.TestCase):
    def test_accepts_canonical_schema_with_code(self):
        self.assertEqual(validate_feature(make_feature()), "geo-1")

    def test_accepts_canonical_schema_without_unreconciled_code(self):
        feature = make_feature()
        feature["properties"].pop("code", None)
        self.assertEqual(validate_feature(feature), "geo-1")

    def test_rejects_legacy_property_aliases(self):
        feature = make_feature()
        feature["properties"]["osm_id"] = "123"
        with self.assertRaisesRegex(RuntimeError, "deprecated property aliases"):
            validate_feature(feature)

    def test_requires_source_identity_for_osm_and_datameet(self):
        feature = make_feature(source="datameet", source_type=None, source_id=None)
        with self.assertRaisesRegex(RuntimeError, "source_type"):
            validate_feature(feature)

    def test_rejects_null_maptiler_attribute_values(self):
        feature = make_feature()
        feature["properties"]["code"] = None
        with self.assertRaisesRegex(RuntimeError, "non-scalar MapTiler properties"):
            validate_feature(feature)

    def test_rejects_nested_database_columns_from_maptiler_properties(self):
        feature = make_feature()
        feature["properties"]["metadata"] = "{}"
        with self.assertRaisesRegex(RuntimeError, "unsupported MapTiler properties"):
            validate_feature(feature)


if __name__ == "__main__":
    unittest.main()
