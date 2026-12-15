"""Offline tests for the Rajya Sabha Digital Sansad adapter."""
import unittest

from scripts.digital_sansad.import_rajya_sabha_members import (
    parse_term_period, parse_rs_term, rs_identity, rs_member_name, unwrap_list, make_person, find_rs_governance,
    find_rs_member_positions, rs_geography_backfill, resolve_geography, historical_state_payload, resolve_party,
    index_rs_people_by_source, is_aggregate_state_label,
)


class RajyaSabhaImporterTests(unittest.TestCase):
    def test_member_identity_and_name(self):
        row = {"mpCode": 2502, "memberName": "Abdulla, Shri M. Mohamed"}
        self.assertEqual(rs_identity(row), "2502")
        self.assertEqual(rs_member_name(row), "Abdulla, Shri M. Mohamed")

    def test_rajya_sabha_identity_does_not_reuse_lok_sabha_person_by_name(self):
        rows = [
            {"id": "lok-sabha-person", "source": "sansad", "source_id": "123", "name": "Same Member"},
            {"id": "rajya-sabha-person", "source": "sansad", "source_id": "RS:123", "name": "Same Member"},
            {"id": "manual-person", "source": None, "source_id": None, "name": "Same Member"},
        ]
        indexed = index_rs_people_by_source(rows)
        self.assertEqual(indexed.get("RS:123")["id"], "rajya-sabha-person")
        self.assertNotIn("123", indexed)
        self.assertNotIn("RS:999", indexed)

    def test_current_sitting_roster_uses_mpsno_and_name(self):
        row = {
            "mpsno": 2717,
            "name": "Shri Example Member",
            "firstName": "Example",
            "lastName": "Member",
            "gender": "M",
            "state": "Rajasthan",
            "party": "Example Party",
            "term": "2020-2026",
        }
        self.assertEqual(rs_identity(row), "2717")
        self.assertEqual(rs_member_name(row), "Shri Example Member")

    def test_mpsno_takes_precedence_over_generic_id(self):
        self.assertEqual(rs_identity({"id": 99, "mpsno": 2717, "name": "Example"}), "2717")

    def test_rs_governance_matches_live_legislative_house_type(self):
        parliament = {"id": "parliament", "name": "Parliament of India", "type": "parliament"}
        house = {"id": "rajya-sabha", "name": "Rajya Sabha", "type": "legislative_house", "parent_entity_id": "parliament"}
        parliaments, houses = find_rs_governance([parliament, house])
        self.assertEqual(parliaments, [parliament])
        self.assertEqual(houses, [house])

    def test_rs_position_reuses_legacy_member_of_parliament_name(self):
        positions = [
            {"id": "legacy", "name": "Member of Parliament", "governance_id": "rs"},
            {"id": "wrong-house", "name": "Member of Parliament", "governance_id": "ls"},
            {"id": "canonical", "name": "Member of Rajya Sabha", "governance_id": "rs"},
        ]
        self.assertEqual(
            [row["id"] for row in find_rs_member_positions(positions, "rs")],
            ["legacy", "canonical"],
        )

    def test_party_resolver_matches_full_name_or_rs_abbreviation(self):
        parties = [{
            "id": "party-inc", "name": "Indian National Congress",
            "short_name": "INC", "slug": "indian-national-congress",
            "type": "political_party",
        }]
        match, ambiguous = resolve_party(["Indian National Congress", "INC"], parties)
        self.assertEqual(match["id"], "party-inc")
        self.assertFalse(ambiguous)

    def test_party_resolver_reports_abbreviation_collision(self):
        parties = [
            {"id": "p1", "name": "Party One", "short_name": "ABC", "type": "political_party"},
            {"id": "p2", "name": "Party Two", "short_name": "ABC", "type": "political_party"},
        ]
        match, ambiguous = resolve_party(["Unknown Party", "ABC"], parties)
        self.assertIsNone(match)
        self.assertTrue(ambiguous)

    def test_unmatched_historical_state_is_prepared_as_former_administrative_geography(self):
        payload = historical_state_payload("Madras State")
        self.assertEqual(payload["type"], "state")
        self.assertEqual(payload["category"], "administrative")
        self.assertEqual(payload["status"], "former")
        self.assertEqual(payload["name"], "Madras State")

    def test_keralam_state_alias_resolves_to_existing_kerala_geography(self):
        geographies = [{
            "id": "kerala-id",
            "name": "Kerala",
            "official_name": None,
            "slug": "kerala",
            "other_names": ["Keralam"],
            "type": "state",
            "category": "administrative",
            "status": "active",
        }]
        geography_id, ambiguous, status = resolve_geography("Keralam", geographies)
        self.assertEqual(geography_id, "kerala-id")
        self.assertFalse(ambiguous)
        self.assertEqual(status, "active")

    def test_rs_geography_backfill_only_fills_an_empty_relationship(self):
        self.assertEqual(
            rs_geography_backfill({"id": "appointment-1", "geography_id": None}, "state-1"),
            {"id": "appointment-1", "geography_id": "state-1"},
        )
        self.assertIsNone(
            rs_geography_backfill({"id": "appointment-1", "geography_id": "curated-state"}, "state-2")
        )
        self.assertIsNone(rs_geography_backfill({"id": "appointment-1", "geography_id": None}, None))

    def test_person_uses_namespaced_rs_identity_and_clean_display_name(self):
        person, source_name, photo = make_person({"mpCode": 2502, "memberName": "Shri Mohamed Abdulla"}, "2502")
        self.assertEqual(person["name"], "Mohamed Abdulla")
        self.assertEqual(person["source_id"], "RS:2502")
        self.assertEqual(source_name, "Shri Mohamed Abdulla")
        self.assertIsNone(photo)

    def test_complete_member_and_tenure_payloads_are_preserved(self):
        member = {"mpCode": 2502, "memberName": "Shri Mohamed Abdulla", "educationLevelCode": "EL3", "professionCode1": "P2", "birthDate": "1980-01-02", "gender": "F", "phoneNumber": "011-12345678", "emailAddress": "member@example.in", "unknownFutureField": {"nested": True}}
        person, _, _ = make_person(member, "2502")
        self.assertEqual(person["metadata"]["source_payloads"]["rajya_sabha_member"], member)
        self.assertEqual(person["birth_date"], "1980-01-02")
        self.assertEqual(person["gender"], "female")
        self.assertEqual(person["phone"], "011-12345678")
        self.assertEqual(person["email"], "member@example.in")
        tenure = {"termNumber": 1, "termPeriod": "01/01/2020-01/01/2026", "extra": "retained"}
        parsed = parse_rs_term(tenure)
        self.assertEqual(parsed["source_record"], tenure)

    def test_term_period(self):
        self.assertEqual(parse_term_period("06/09/2021-24/07/2025"), ("2021-09-06", "2025-07-24"))
        self.assertEqual(parse_term_period("invalid"), (None, None))
        self.assertEqual(parse_term_period(None), (None, None))

    def test_term_fields_and_retirement(self):
        result = parse_rs_term({
            "termNumber": 1, "termPeriod": "06/09/2021-24/07/2025",
            "state": "Tamil Nadu", "party": "Dravida Munnetra Kazhagam",
            "reasonAndVacation": "Retirement", "vacationDate": None,
        }, {"mpCode": 2502})
        self.assertEqual(result["started_at"], "2021-09-06")
        self.assertEqual(result["ended_at"], "2025-07-24")
        self.assertEqual(result["state_name"], "Tamil Nadu")
        self.assertEqual(result["party_name"], "Dravida Munnetra Kazhagam")
        self.assertEqual(result["reason_and_vacation"], "Retirement")
        self.assertEqual(result["membership_type"], "elected")
        self.assertEqual(result["status"], "former")
        self.assertIn("Rajya Sabha tenure 1", result["term"])

    def test_future_retirement_date_is_preserved(self):
        self.assertEqual(parse_term_period("01/07/2024-30/06/2030"), ("2024-07-01", "2030-06-30"))

    def test_nominated_member_has_no_state(self):
        result = parse_rs_term({"termNumber": 1, "termPeriod": "01/01/2020-01/01/2026", "state": "Nominated"})
        self.assertEqual(result["membership_type"], "nominated")
        self.assertIsNone(result["state_name"])

    def test_aggregate_state_bucket_is_not_created_as_geography(self):
        self.assertTrue(is_aggregate_state_label("Others"))
        self.assertTrue(is_aggregate_state_label("Other"))
        self.assertFalse(is_aggregate_state_label("Madras"))

    def test_list_envelope(self):
        rows, meta = unwrap_list({"data": {"content": [{"mpCode": 1}], "totalElements": 1}})
        self.assertEqual(rows, [{"mpCode": 1}])
        self.assertEqual(meta["totalElements"], 1)


if __name__ == "__main__":
    unittest.main()
