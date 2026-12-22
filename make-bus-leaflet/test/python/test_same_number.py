"""same_number.py -- one route number, two different buses (codebase review 7, R2 N53).

Wisbech's sheet went live with Lynx's 46 to King's Lynn drawn as Stagecoach East's 46 to March. The guard
against it was tested on rows a person had already told apart, and could never fire on a real build. So
these cases start from a FEED, and the first asserts the grouping that hid the fault is still there.

Stops lie on two roads out of a town at (52.0, 0.0): 0.009 degrees of latitude is very nearly 1 km.
"""
import os
import sqlite3
import unittest

import _engine
import _stubs

sn = _engine.load("same_number")
dt = _engine.load("draft_town")
gq = _engine.load("gtfs_query")

TOWN = ["T1", "T2"]
WHERE = {"T1": (52.0, 0.0), "T2": (52.002, 0.0)}
WHERE.update({f"N{i}": (52.0 + 0.018 * i, 0.0) for i in range(1, 9)})     # north, 2 km apart
WHERE.update({f"S{i}": (52.0 - 0.018 * i, 0.0) for i in range(1, 9)})     # south
NORTH, SOUTH = [f"N{i}" for i in range(1, 9)], [f"S{i}" for i in range(1, 9)]


class Feed(unittest.TestCase):
    def feed(self, *runs):
        """runs: (operator, number, stops, journeys)."""
        t = {"stops": [{"stop_id": s, "stop_name": s + " Street", "stop_lat": str(a), "stop_lon": str(b)}
                       for s, (a, b) in WHERE.items()],
             "agency": [], "routes": [], "trips": [], "stop_times": [], "calendar": [_stubs.every_day("ALL")]}
        for i, (op, number, stops, n) in enumerate(runs):
            if op not in [a["agency_name"] for a in t["agency"]]:
                t["agency"].append({"agency_id": op, "agency_name": op})
            t["routes"].append({"route_id": f"R{i}", "agency_id": op, "route_short_name": number})
            for k in range(n):
                t["trips"].append({"route_id": f"R{i}", "service_id": "ALL", "trip_id": f"R{i}-{k}",
                                   "trip_headsign": "x", "direction_id": "0"})
                t["stop_times"] += [{"trip_id": f"R{i}-{k}", "stop_id": s, "stop_sequence": str(j),
                                     "departure_time": "10:%02d:00" % j, "arrival_time": "10:%02d:00" % j}
                                    for j, s in enumerate(stops)]
        self.db = _stubs.gtfs_db(os.path.join(_stubs.scratch("same-number-"), "bus.sqlite"), t)

    def find(self, *numbers):
        con = sqlite3.connect(self.db)
        self.addCleanup(con.close)
        return sn.find(con.cursor(), numbers or ["46"], TOWN)

    def wisbech(self):
        self.feed(("Lynx", "46", TOWN + NORTH, 3), ("Stagecoach East", "46", TOWN + SOUTH, 9),
                  ("Lynx", "60", TOWN + NORTH, 2))


class TwoBuses(Feed):
    def test_s1_still_groups_the_two_46s_into_one_row(self):
        """Why the question is asked of the feed: after this nothing can tell them apart."""
        self.wisbech()
        rows = [s for s in gq.query(self.db, near=(52.0, 0.0, 1.0))["services"] if s["route"] == "46"]
        self.assertEqual([r["operator"] for r in rows], ["Lynx / Stagecoach East"])

    def test_wisbechs_two_46s_are_two_buses(self):
        self.wisbech()
        self.assertEqual(self.find("46", "60"), [{"route": "46", "buses": [
            {"operators": ["Lynx"], "journeys": 3, "to": "N8"},
            {"operators": ["Stagecoach East"], "journeys": 9, "to": "S8"}]}])

    def test_the_refusal_names_both_operators_and_where_each_goes(self):
        self.wisbech()

        class Namer:
            def name(self, sid, la, lo):
                return {"N8": "King's Lynn", "S8": "March"}.get(sid, ""), True
        self.assertEqual(dt.two_buses(self.db, ["46", "60"], ("T",), TOWN, Namer()),
                         ["46 is 2 different buses: Lynx's goes to King's Lynn; Stagecoach East's goes to March"])

    def test_two_buses_that_part_only_at_the_far_end_are_two(self):
        """King's Acre's X15s share the first half of the road and finish in different towns."""
        self.feed(("A", "46", TOWN + NORTH[:4] + ["S7"], 2), ("B", "46", TOWN + NORTH[:4] + ["S3"], 2))
        self.assertEqual(len(self.find()), 1)

    def test_a_different_road_to_the_same_end_is_two(self):
        self.feed(("A", "46", TOWN + NORTH[:6] + TOWN[:1], 2), ("B", "46", TOWN + SOUTH[:6] + TOWN[:1], 2))
        self.assertEqual(len(self.find()), 1)


class OneBus(Feed):
    def test_a_joint_service_is_one(self):
        self.feed(("Salisbury Reds", "46", TOWN + NORTH, 9), ("Stagecoach South", "46", TOWN + NORTH, 3))
        self.assertEqual(self.find(), [])

    def test_a_joint_service_with_one_operator_on_the_short_journeys_is_one(self):
        self.feed(("A", "46", TOWN + NORTH, 9), ("B", "46", TOWN + NORTH[:2], 3))
        self.assertEqual(self.find(), [])

    def test_one_odd_journey_does_not_split_a_joint_service(self):
        self.feed(("A", "46", TOWN + NORTH, 9), ("A", "46", TOWN + SOUTH, 1), ("B", "46", TOWN + NORTH, 3))
        self.assertEqual(self.find(), [])

    def test_two_halves_that_a_third_operator_joins_are_one(self):
        self.feed(("A", "46", TOWN + NORTH, 5), ("B", "46", TOWN + SOUTH, 5),
                  ("C", "46", NORTH[::-1] + TOWN + SOUTH, 5))
        self.assertEqual(self.find(), [])

    def test_one_operators_route_filed_in_two_halves_is_one(self):
        """First's A at Wisbech: King's Lynn to Wisbech and Wisbech to Peterborough."""
        self.feed(("First", "46", TOWN + NORTH, 5), ("First", "46", TOWN + SOUTH, 5))
        self.assertEqual(self.find(), [])

    def test_a_bus_of_that_number_that_never_calls_in_the_town_is_not_asked_about(self):
        self.feed(("A", "46", TOWN + NORTH, 5), ("B", "46", SOUTH, 5))
        self.assertEqual(self.find(), [])


if __name__ == "__main__":
    unittest.main()
