"""Tests for the raw-only Digital Sansad import stage."""
import unittest

from scripts.digital_sansad.import_raw_members import merge_source_payload, group_rows


class RawImportTests(unittest.TestCase):
    def test_complete_payload_is_stored_without_normalising_source_fields(self):
        payload = {
            "mpsno": 5071,
            "categoryCode": " (SC) ",
            "personalPhone": "08120003005 (M)",
            "email": ["ujjainmp22@gmail.com", "anil.firojiya@mpls.sansad.in"],
            "unknownFutureField": {"nested": [1, 2]},
        }
        metadata = merge_source_payload({"curated": {"keep": True}}, "lok_sabha", payload)
        self.assertEqual(metadata["source_payloads"]["lok_sabha_member"], payload)
        self.assertEqual(metadata["curated"], {"keep": True})
        self.assertEqual(metadata["source_payload_stage"], "raw")
        self.assertNotIn("email", metadata)
        self.assertNotIn("phone", metadata)
        self.assertNotIn("social_category", metadata)

    def test_house_payloads_are_independent(self):
        metadata = merge_source_payload({}, "lok_sabha", {"mpsno": 10})
        metadata = merge_source_payload(metadata, "rajya_sabha", {"mpsno": 10})
        self.assertEqual(metadata["source_payloads"]["lok_sabha_member"], {"mpsno": 10})
        self.assertEqual(metadata["source_payloads"]["rajya_sabha_member"], {"mpsno": 10})

    def test_group_rows_by_shape_for_postgrest(self):
        rows = [{"id": "1", "metadata": {}}, {"name": "New", "slug": "new"}]
        self.assertEqual(len(group_rows(rows)), 2)


if __name__ == "__main__":
    unittest.main()
