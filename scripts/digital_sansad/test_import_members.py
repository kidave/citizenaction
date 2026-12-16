"""Regression tests for the Digital Sansad importer; no network or database required."""
import unittest

from scripts.public_officials.name_normalization import normalize_person_name, person_name_key

from scripts.digital_sansad.import_members import (
    find_lok_sabha_governance,
    resolve_person_match,
    resolve_party,
    appointment_fields_from_source,
    appointment_status_from_source,
    is_current_lok_sabha_term,
    extract_lok_sabha_term,
    extract_lok_sabha_terms,
    is_constituency_applicable,
    appointment_dates_from_source,
    normalize_education,
    person_photo_storage_path,
    group_rows_by_insert_shape,
    should_upload_source_photo,
    resolve_geography,
    resolve_historical_constituency,
    resolve_approved_sansad_mapping,
    to_person,
    normalize_gender,
    normalize_marital_status,
    merge_missing,
    unique_slug,
)


class DigitalSansadImporterTests(unittest.TestCase):
    def test_public_official_names_remove_honorifics_without_removing_name_parts(self):
        self.assertEqual(normalize_person_name("Shri Amar Singh"), "Amar Singh")
        self.assertEqual(normalize_person_name("Dr. Amar Singh"), "Amar Singh")
        self.assertEqual(normalize_person_name("Smt. Aparajita Sarangi"), "Aparajita Sarangi")
        self.assertEqual(normalize_person_name("Shri Dr. Kumar"), "Kumar")
        self.assertEqual(normalize_person_name("Kumar Singh"), "Kumar Singh")
        self.assertEqual(normalize_person_name("  PROF.  R. K. Sharma  "), "R. K. Sharma")
        self.assertEqual(normalize_person_name("Śrī Amar Singh"), "Śrī Amar Singh")
        self.assertIsNone(normalize_person_name("  "))

    def test_person_name_key_is_stable_for_honorific_and_punctuation_variants(self):
        self.assertEqual(person_name_key("Shri Amar Singh"), person_name_key("Dr. Amar Singh"))
        self.assertEqual(person_name_key("Aparajita-Sarangi"), person_name_key("Smt Aparajita Sarangi"))
        self.assertEqual(person_name_key("R. K. Sharma"), person_name_key("r k sharma"))

    def test_bulk_insert_rows_are_grouped_by_populated_column_shape(self):
        rows = [
            {"name": "A", "slug": "a", "metadata": {}},
            {"name": "B", "slug": "b", "metadata": {}, "birth_date": "1970-01-01"},
            {"name": "C", "slug": "c", "metadata": {}},
            {"name": "D", "slug": "d", "metadata": {}, "email": "d@example.in"},
            {"name": "E", "slug": "e", "metadata": {}, "birth_date": "1980-01-01"},
        ]
        groups = group_rows_by_insert_shape(rows)
        self.assertEqual(len(groups), 3)
        self.assertEqual([len(group) for group in groups], [2, 2, 1])
        for group in groups:
            expected_keys = set(group[0])
            self.assertTrue(all(set(row) == expected_keys for row in group))
        # Grouping must not add explicit nulls or mutate source rows.
        self.assertNotIn("birth_date", groups[0][0])
        self.assertNotIn("email", groups[0][0])
        self.assertEqual(rows[1]["birth_date"], "1970-01-01")

    def test_photo_recovery_retries_missing_or_official_remote_images(self):
        self.assertTrue(should_upload_source_photo(None, "https://sansad.in/photo.jpg"))
        self.assertTrue(should_upload_source_photo({"image_url": None}, "https://sansad.in/photo.jpg"))
        self.assertTrue(should_upload_source_photo({"image_url": "https://sansad.in/old.jpg"}, "https://sansad.in/photo.jpg"))
        self.assertFalse(should_upload_source_photo(
            {"image_url": "https://example.com/manual.jpg"}, "https://sansad.in/photo.jpg"
        ))
        self.assertFalse(should_upload_source_photo(
            {"image_url": "https://project.supabase.co/storage/v1/object/public/governance/person/abc.jpg"},
            "https://sansad.in/photo.jpg",
        ))
        self.assertFalse(should_upload_source_photo({"image_url": None}, None))

    def test_current_term_requires_explicit_18th_lok_sabha_evidence(self):
        self.assertTrue(is_current_lok_sabha_term({"lsExpr": "18th Lok Sabha"}))
        self.assertTrue(is_current_lok_sabha_term({"lsExpr": "18"}))
        self.assertFalse(is_current_lok_sabha_term({"status": "active"}))
        self.assertFalse(is_current_lok_sabha_term({"lsExpr": "17th Lok Sabha", "status": "active"}))
        self.assertFalse(is_current_lok_sabha_term({"lsExpr": "18th Lok Sabha", "status": "former"}))
        self.assertFalse(is_current_lok_sabha_term({"lsExpr": "18th Lok Sabha", "status": "resigned"}))
        self.assertFalse(is_current_lok_sabha_term({}))

    def test_appointment_status_comes_from_the_matching_source_record(self):
        suspended = {"mpsno": 1, "status": "suspended", "officialPhone": "011-5555", "officialEmail": "office@example.in"}
        sitting = {"mpsno": 2, "status": "active", "officialPhone": "011-6666"}
        self.assertEqual(appointment_status_from_source(suspended, True), "suspended")
        self.assertEqual(appointment_status_from_source(sitting, True), "sitting")
        self.assertEqual(appointment_status_from_source({}, True), "sitting")
        self.assertEqual(appointment_status_from_source({}, False), "unknown")
        fields = appointment_fields_from_source(suspended, True)
        self.assertEqual(fields, {
            "term": None, "started_at": None, "ended_at": None,
            "appointment_status": "suspended",
            "official_phone": "011-5555",
            "official_email": "office@example.in",
        })
        # A following row must not leak its status or contact fields into this one.
        other = appointment_fields_from_source(sitting, True)
        self.assertEqual(other["official_phone"], "011-6666")
        self.assertIsNone(other["official_email"])

    def test_lok_sabha_must_be_child_of_parliament(self):
        rows = [
            {"id": "p1", "name": "Parliament of India", "type": "legislature"},
            {"id": "ls1", "name": "Lok Sabha", "type": "legislature", "parent_entity_id": "p1"},
            {"id": "ls2", "name": "Lok Sabha", "type": "legislature", "parent_entity_id": "other"},
            {"id": "rs1", "name": "Rajya Sabha", "type": "legislature", "parent_entity_id": "p1"},
        ]
        parliaments, houses = find_lok_sabha_governance(rows)
        self.assertEqual([r["id"] for r in parliaments], ["p1"])
        self.assertEqual([r["id"] for r in houses], ["ls1"])

    def test_duplicate_parliament_fails_closed(self):
        rows = [
            {"id": "p1", "name": "Parliament of India"},
            {"id": "p2", "name": "Parliament of India"},
            {"id": "ls1", "name": "Lok Sabha", "type": "legislature", "parent_entity_id": "p1"},
        ]
        parliaments, houses = find_lok_sabha_governance(rows)
        self.assertEqual(len(parliaments), 2)
        self.assertEqual(houses, [])

    def test_person_photo_storage_path_uses_database_person_id(self):
        self.assertEqual(person_photo_storage_path("person-uuid-123", "jpg"), "person/person-uuid-123.jpg")

    def test_person_slug_uses_name_and_incremental_suffix_only_for_collisions(self):
        person = to_person({"mpsno": 1234, "fullName": "Asha Patel"})
        self.assertEqual(person["slug"], "asha-patel")
        reserved = {"asha-patel", "asha-patel-2"}
        self.assertEqual(unique_slug("asha-patel", reserved), "asha-patel-3")
        self.assertEqual(unique_slug("different-name", reserved), "different-name")

    def test_identity_match_uses_dob_gender_and_contacts(self):
        incoming = to_person({
            "mpsno": 7003, "fullName": "Shri Asha Patel",
            "birthDate": "1980-01-02", "gender": "F",
            "phoneNumber": "+91 98765 43210", "emailAddress": "ASHA@example.in",
        })
        wrong = {"id": "wrong", "name": "Asha Patel", "birth_date": "1979-01-02", "gender": "female"}
        right = {
            "id": "right", "name": "Asha Patel", "birth_date": "1980-01-02", "gender": "female",
            "phone": "9876543210", "email": "asha@example.in",
        }
        match, reason, ids = resolve_person_match(incoming, [wrong, right])
        self.assertEqual(match["id"], "right")
        self.assertEqual(reason, "corroborated")
        self.assertEqual(ids, [])

    def test_identity_match_rejects_conflicting_dob(self):
        incoming = to_person({"mpsno": 7004, "fullName": "Asha Patel", "birthDate": "1980-01-02"})
        existing = {"id": "p1", "name": "Asha Patel", "birth_date": "1979-01-02"}
        match, reason, ids = resolve_person_match(incoming, [existing])
        self.assertIsNone(match)
        self.assertEqual(reason, "identity_conflict")
        self.assertEqual(ids, ["p1"])

    def test_identity_match_does_not_choose_between_unverified_duplicate_names(self):
        incoming = to_person({"mpsno": 7005, "fullName": "Asha Patel"})
        candidates = [{"id": "p1", "name": "Asha Patel"}, {"id": "p2", "name": "Asha Patel"}]
        match, reason, ids = resolve_person_match(incoming, candidates)
        self.assertIsNone(match)
        self.assertEqual(reason, "ambiguous_name")
        self.assertEqual(ids, ["p1", "p2"])

    def test_lok_sabha_governance_matches_live_legislative_house_type(self):
        parliament = {"id": "parliament", "name": "Parliament of India", "type": "parliament"}
        house = {"id": "lok-sabha", "name": "Lok Sabha", "type": "legislative_house", "parent_entity_id": "parliament"}
        parliaments, houses = find_lok_sabha_governance([parliament, house])
        self.assertEqual(parliaments, [parliament])
        self.assertEqual(houses, [house])

    def test_person_uses_clean_name_as_canonical_display_name(self):
        person = to_person({"mpsno": 7001, "fullName": "Shri Dr. Amar Singh"})
        self.assertEqual(person["name"], "Amar Singh")
        self.assertEqual(person["source"], "sansad")
        self.assertEqual(person["source_id"], "7001")

    def test_person_maps_public_contact_fields_without_constituency_metadata(self):
        person = to_person({
            "mpsno": 344,
            "fullName": "Example Member",
            "constituency": "Example Constituency",
            "email": "member@example.in",
            "phone": "011-12345678",
            "birthDate": "01/01/1970",
            "qualification": "Graduate",
            "education": "Bachelor of Arts",
            "profession": "Lawyer",
        })
        self.assertEqual(person["email"], "member@example.in")
        self.assertEqual(person["phone"], "011-12345678")
        self.assertEqual(person["metadata"]["education"], [
            {"qualification": "Graduate"},
            {"qualification": "Bachelor of Arts"},
        ])
        self.assertEqual(person["metadata"]["professions"], [{"title": "Lawyer"}])
        self.assertNotIn("qualification", person)
        self.assertNotIn("profession", person)
        self.assertEqual(person["birth_date"], "1970-01-01")
        self.assertNotIn("constituency", person["metadata"])
        self.assertNotIn("lsExpr", person["metadata"])
        self.assertNotIn("status", person["metadata"])
        self.assertEqual(person["source"], "sansad")
        self.assertEqual(person["source_id"], "344")
        self.assertNotIn("mpsno", person["metadata"])



    def test_complete_source_payload_is_preserved_for_future_mapping(self):
        source = {"mpsno": 344, "fullName": "Payload Example", "educationLevelCode": "EL2", "professionCode1": "P3", "unknownFutureField": {"nested": [1, 2, 3]}}
        person = to_person(source)
        self.assertEqual(person["metadata"]["source_payloads"]["lok_sabha_member"], source)

    def test_person_maps_identity_contact_aliases_and_short_gender_codes(self):
        person = to_person({
            "mpsno": 7006, "fullName": "Contact Example",
            "birthdate": "02/01/1980", "gender": "F",
            "phoneNumber": "+91 98765 43210", "emailId": "person@example.in",
        })
        self.assertEqual(person["birth_date"], "1980-01-02")
        self.assertEqual(person["gender"], "female")
        self.assertEqual(person["phone"], "+91 98765 43210")
        self.assertEqual(person["email"], "person@example.in")

    def test_gender_is_normalized_to_supported_enum_values(self):
        self.assertEqual(normalize_gender(" Male "), "male")
        self.assertEqual(normalize_gender("FEMALE"), "female")
        self.assertEqual(normalize_gender("M"), "male")
        self.assertEqual(normalize_gender("F"), "female")
        self.assertEqual(normalize_gender("Other"), "other")
        self.assertIsNone(normalize_gender("transgender"))
        self.assertIsNone(normalize_gender(None))

    def test_marital_status_maps_to_supported_database_enum_values(self):
        self.assertEqual(normalize_marital_status('Married'), 'married')
        self.assertEqual(normalize_marital_status('Unmarried'), 'single')
        self.assertEqual(normalize_marital_status('Widow'), 'widowed')
        self.assertIsNone(normalize_marital_status('Unknown status'))

    def test_person_maps_gender_marital_status_and_multiple_contacts(self):
        person = to_person({
            "mpsno": 9876, "fullName": "Contact Example", "gender": "Female",
            "maritalStatus": "Married",
            "phoneNumbers": ["111-222-3333", "444-555-6666"],
            "emailAddresses": ["one@example.in", "two@example.in"],
        })
        self.assertEqual(person["source"], "sansad")
        self.assertEqual(person["source_id"], "9876")
        self.assertNotIn("mpsno", person["metadata"])
        self.assertEqual(person["gender"], "female")
        self.assertEqual(person["marital_status"], "married")
        self.assertEqual(person["phone"], "111-222-3333")
        self.assertEqual(person["email"], "one@example.in")
        self.assertEqual(person["metadata"]["phones"], ["111-222-3333", "444-555-6666"])
        self.assertEqual(person["metadata"]["emails"], ["one@example.in", "two@example.in"])
        self.assertNotIn("gender", person["metadata"])

    def test_merge_missing_cleans_only_legacy_honorifics_on_matching_names(self):
        incoming = to_person({"mpsno": 7002, "fullName": "Amar Singh"})
        patch = merge_missing({"name": "Shri Amar Singh", "metadata": {}}, incoming)
        self.assertEqual(patch["name"], "Amar Singh")

        different = merge_missing({"name": "A. Kumar", "metadata": {}}, incoming)
        self.assertNotIn("name", different)

    def test_merge_missing_migrates_legacy_mpsno_to_canonical_identity(self):
        existing = {
            "source": None, "source_id": None,
            "metadata": {"official_source": "Digital Sansad", "mpsno": "5031"},
        }
        incoming = to_person({"mpsno": 5031, "fullName": "Example Member"})
        patch = merge_missing(existing, incoming)
        self.assertEqual(patch["source"], "sansad")
        self.assertEqual(patch["source_id"], "5031")
        self.assertNotIn("mpsno", patch["metadata"])

    def test_merge_missing_does_not_overwrite_curated_demographics(self):
        patch = merge_missing(
            {"gender": "female", "marital_status": "Single", "metadata": {"gender": "Female"}},
            {"gender": "male", "marital_status": "Married", "metadata": {"gender": "Male"}},
        )
        self.assertNotIn("gender", patch)
        self.assertNotIn("marital_status", patch)
        self.assertNotIn("gender", patch["metadata"])
        patch = merge_missing(
            {"gender": None, "marital_status": None, "metadata": {}},
            {"gender": "female", "marital_status": "Married", "metadata": {"emails": ["a@example.in"]}},
        )
        self.assertEqual(patch["gender"], "female")
        self.assertEqual(patch["marital_status"], "Married")
        self.assertEqual(patch["metadata"]["emails"], ["a@example.in"])

    def test_multiple_qualifications_and_professions_are_canonical_metadata(self):
        person = to_person({
            "mpsno": 346,
            "fullName": "Multi Profile Example",
            "qualification": [{"degree": "Graduate"}, {"degree": "Post Graduate"}],
            "education": [
                {"degree": "B.A.", "institution": "Example University"},
                {"degree": "LL.B."},
            ],
            "profession": "Advocate; Social Worker",
            "profession2": "Farmer",
        })
        metadata = person["metadata"]
        self.assertEqual(metadata["education"], [
            {"qualification": "Graduate"},
            {"qualification": "Post Graduate"},
            {"qualification": "B.A.", "institution": "Example University"},
            {"qualification": "LL.B."},
        ])
        self.assertEqual(metadata["professions"], [
            {"title": "Advocate"}, {"title": "Social Worker"}, {"title": "Farmer"},
        ])
        self.assertNotIn("qualification", person)
        self.assertNotIn("profession", person)

    def test_party_resolution_prefers_stable_digital_sansad_source_identity(self):
        parties = [
            {"id": "party-1", "name": "Example Party", "short_name": "EP", "type": "political_party",
             "source": "digital_sansad", "source_id": "101"},
            {"id": "party-2", "name": "Example Party", "short_name": "EP", "type": "political_party",
             "source": "digital_sansad", "source_id": "202"},
        ]
        party, ambiguous = resolve_party("Example Party", parties, "202")
        self.assertEqual(party["id"], "party-2")
        self.assertFalse(ambiguous)
        party, ambiguous = resolve_party("Example Party", parties)
        self.assertIsNone(party)
        self.assertTrue(ambiguous)

    def test_structured_education_values_are_flattened(self):
        person = to_person({
            "mpsno": 345,
            "fullName": "Education Example",
            "education": [
                {"degree": "B.A.", "institution": "Example University"},
                "LL.B.",
            ],
        })
        self.assertEqual(person["metadata"]["education"], [
            {"qualification": "B.A.", "institution": "Example University"},
            {"qualification": "LL.B."},
        ])

    def test_comma_separated_lok_sabha_terms_create_individual_terms(self):
        record = {"mpsno": "2813", "fullName": "Mrutyunjaya Nayak", "lsExpr": "7,10,11"}
        self.assertEqual(extract_lok_sabha_terms(record), [
            "7th Lok Sabha", "10th Lok Sabha", "11th Lok Sabha",
        ])
        self.assertIsNone(extract_lok_sabha_term(record))
        self.assertEqual(extract_lok_sabha_terms({"lsExpr": "18th Lok Sabha"}), ["18th Lok Sabha"])
        self.assertEqual(extract_lok_sabha_terms({"lsExpr": "17th and 18th Lok Sabha"}), [
            "17th Lok Sabha", "18th Lok Sabha",
        ])

    def test_constituency_absence_is_not_a_failed_geography_match(self):
        self.assertFalse(is_constituency_applicable({}, None))
        self.assertFalse(is_constituency_applicable({"isNominated": True}, ""))
        self.assertFalse(is_constituency_applicable({}, "Nominated"))
        self.assertFalse(is_constituency_applicable({}, "N/A"))
        self.assertTrue(is_constituency_applicable({}, "Phulbani"))

    def test_term_and_dates_are_extracted_without_inventing_historical_dates(self):
        self.assertEqual(extract_lok_sabha_term({"lsExpr": "17th Lok Sabha"}), "17th Lok Sabha")
        self.assertEqual(extract_lok_sabha_term({"lsExpr": "18th Lok Sabha"}), "18th Lok Sabha")
        self.assertIsNone(extract_lok_sabha_term({"lsExpr": "17th and 18th Lok Sabha"}))
        self.assertEqual(appointment_dates_from_source({"startDate": "04/06/2019", "endDate": "01/06/2024"}, "17th Lok Sabha"), ("2019-06-04", "2024-06-01"))
        self.assertEqual(appointment_dates_from_source({}, "17th Lok Sabha"), (None, None))
        # The institutional term start is not an individual's appointment date.
        self.assertEqual(appointment_dates_from_source({}, "18th Lok Sabha"), (None, None))

    def test_education_is_structured_and_multiple_degrees_are_preserved(self):
        self.assertEqual(normalize_education(["Bachelor of Arts", {"degree": "B.Com.", "institution": "Example College"}]), [
            {"qualification": "Bachelor of Arts"},
            {"qualification": "B.Com.", "institution": "Example College"},
        ])

    def test_geography_resolution_requires_unique_match(self):
        rows = [{"id": "g1", "name": "Example", "slug": "example", "other_names": [], "status": "active"}]
        self.assertEqual(resolve_geography("Example", rows)[0], "g1")
        rows.append({"id": "g2", "name": "Other", "slug": "other", "other_names": ["Example"], "status": "active"})
        geography_id, ambiguous, _ = resolve_geography("Example", rows)
        self.assertIsNone(geography_id)
        self.assertTrue(ambiguous)

    def test_approved_admin_constituency_mapping_is_used_with_state_context(self):
        mappings = [
            {"id": "m1", "source_name": "Bombay North", "source_state": "Maharashtra",
             "geography_id": "g1", "resolution_type": "other_name", "review_status": "approved"},
            {"id": "m2", "source_name": "Bombay North", "source_state": "Gujarat",
             "geography_id": "g2", "resolution_type": "other_name", "review_status": "approved"},
            {"id": "m3", "source_name": "Pending Name", "source_state": "Maharashtra",
             "geography_id": "g3", "resolution_type": "other_name", "review_status": "pending"},
        ]
        row, ambiguous, matched = resolve_approved_sansad_mapping("Bombay North", "Maharashtra", mappings)
        self.assertEqual(row["id"], "m1")
        self.assertFalse(ambiguous)
        self.assertTrue(matched)

        row, ambiguous, matched = resolve_approved_sansad_mapping("Bombay North", None, mappings)
        self.assertIsNone(row)
        self.assertTrue(ambiguous)
        self.assertTrue(matched)

        row, ambiguous, matched = resolve_approved_sansad_mapping("Pending Name", "Maharashtra", mappings)
        self.assertIsNone(row)
        self.assertFalse(ambiguous)
        self.assertFalse(matched)

    def test_historical_constituency_resolution_requires_unique_name_or_state(self):
        rows = [
            {"id": "h1", "name": "Bombay North", "state_name": "Maharashtra"},
            {"id": "h2", "name": "Bombay North", "state_name": "Gujarat"},
        ]
        self.assertEqual(resolve_historical_constituency("Bombay North", "Maharashtra", rows), ("h1", False))
        self.assertEqual(resolve_historical_constituency("Bombay North", None, rows), (None, True))
        self.assertEqual(resolve_historical_constituency("Unknown", None, rows), (None, False))


if __name__ == "__main__":
    unittest.main()
