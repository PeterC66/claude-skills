"""A dial-a-ride in the feed is named on the sheet, never drawn as a bus that runs.

Found on Lincolnshire's sheets by engine 1.2.7's third proving sample (buses-data plan
item 16, 17 December 2026): Tallington's 4S was drawn through a string of dummy stops,
each called "Demand Responsive Area". on_demand.py says how one is told; these ask the
rule, and each of the three places that choose a town's buses by it.

The fixture's town is centred on (52.0, 0.0); 0.009 degrees of latitude is very nearly 1 km.
"""
import os
import re
import sqlite3
import unittest

import _engine
import _stubs

od = _engine.load("on_demand")
bt = _engine.load("bootstrap_town")
dt = _engine.load("draft_town")
census = _engine.load("services_census")

CENTRE = (52.0, 0.0)
TODAY = "20261217"
STOPS = {"HIGH": 52.0, "MILL": 52.005, "V1": 52.05, "V2": 52.10, "V3": 52.15, "CITY": 52.20}
ZONES = {f"Z{i}": 52.001 + i * 0.03 for i in range(6)}


class _Feed(unittest.TestCase):
    def setUp(self):
        stops = [{"stop_id": s, "stop_name": s, "stop_lat": str(la), "stop_lon": "0.0"} for s, la in STOPS.items()]
        stops += [{"stop_id": s, "stop_name": "Demand Responsive Area", "stop_lat": str(la), "stop_lon": "0.0"}
                  for s, la in ZONES.items()]
        routes, trips, times = [], [], []

        def trip(route, tid, calls, minutes):
            if not any(r["route_id"] == "R" + route for r in routes):
                routes.append({"route_id": "R" + route, "agency_id": "OP", "route_short_name": route})
            trips.append({"route_id": "R" + route, "service_id": "S", "trip_id": tid, "trip_headsign": "x",
                          "direction_id": "0"})
            for i, sid in enumerate(calls):
                m = round(i * minutes / (len(calls) - 1))
                times.append({"trip_id": tid, "stop_id": sid, "stop_sequence": str(i + 1),
                              "departure_time": f"{9 + m // 60:02}:{m % 60:02}:00"})

        trip("4S", "booked", ["HIGH", "Z3", "Z0", "Z5", "Z1"], 120)                    # four zones in five
        trip("4R", "fast", ["HIGH", "V3", "V1", "Z2", "V2", "CITY", "MILL"], 10)       # one in seven, 400 km/h
        trip("99", "touches", ["HIGH", "Z1", "V1", "V2", "CITY"], 60)                  # a real bus, 22 km/h
        trip("367", "timed", ["HIGH", "MILL", "V1", "V2"], 30)                         # a timetable...
        for n in range(3):
            trip("367", f"tail{n}", ["HIGH", "Z0", "Z1", "V3"], 60)                    # ...and bookings, more often
        trip("12", "zoneonly", ["Z0", "V1", "V2", "V3", "CITY"], 60)                   # a real bus; here only a zone
        trip("7", "mad", ["HIGH", "V1", "V2", "CITY"], 1)                              # broken times and no zone
        self.db = os.path.join(_stubs.scratch("on-demand-"), "g.sqlite")
        _stubs.gtfs_db(self.db, {
            "agency": [{"agency_id": "OP", "agency_name": "TransportConnect"}], "routes": routes, "stops": stops,
            "trips": trips, "stop_times": times, "calendar": [_stubs.every_day("S", start="20260101", end="20271231")]})
        self.con = sqlite3.connect(self.db)
        self.cur = self.con.cursor()
        self.addCleanup(self.con.close)


class Booked(_Feed):
    def test_a_journey_mostly_of_zones_or_at_an_impossible_speed_is_booked(self):
        zones, booked = od.booked(self.cur)
        self.assertEqual(zones, set(ZONES))
        self.assertEqual(booked, {"booked", "fast", "tail0", "tail1", "tail2"})

    def test_a_feed_with_no_zones_has_nothing_booked_however_odd_its_times(self):
        self.cur.execute("DELETE FROM stops WHERE stop_name LIKE 'Demand%'")
        self.assertEqual(od.booked(self.cur), (set(), set()))


class LeftOff(_Feed):
    def _drop(self):
        stops = bt.in_town_stops(self.cur, *CENTRE, 1.6)
        svcs = [{"route": r} for r in ("4R", "4S", "7", "12", "99", "367")]
        return bt.drop_undrawable(self.cur, svcs, stops, -1, 1.6, centre=CENTRE, today=TODAY)

    def test_s1_leaves_off_what_nobody_can_catch_here_without_booking(self):
        kept, dropped = self._drop()
        self.assertEqual([s["route"] for s in kept], ["7", "99", "367"])
        self.assertEqual(dropped, [(r, bt.BOOKED) for r in ("4R", "4S", "12")])

    def test_the_census_does_not_call_one_lost(self):
        rows = {c["route"]: c for c in census.take(self.cur, CENTRE, today=TODAY)}
        self.assertEqual(sorted(r for r, c in rows.items() if not c["live"]), ["12", "4R", "4S"])
        self.assertIn("books", rows["4S"]["why"])
        # the same route's timetabled journeys still count, and at the stop they call at
        self.assertEqual(rows["367"]["nearestStop"], "HIGH (HIGH)")

    def test_a_zone_never_centres_the_sheet(self):
        src = census._read(bt.__file__)
        self.assertRegex(src, r'anchor=chosen_anchor\(cur,real,')
        self.assertRegex(src, r'real=\[s for s in stops if s\[0\] not in zones\] or stops')


class Drawn(_Feed):
    def test_the_line_is_a_timetabled_journey_and_never_runs_to_a_zone(self):
        town = dt.stops_within(self.db, *CENTRE, 1.6)
        got = dt.gtfs_full_chains(self.db, ["367", "99"], ("HIGH",), town)
        self.assertEqual([d["stops"] for d in got["367"]["directions"]], [["HIGH", "MILL", "V1", "V2"]])
        self.assertEqual([d["stops"] for d in got["99"]["directions"]], [["HIGH", "V1", "V2", "CITY"]])


class Named(unittest.TestCase):
    def test_the_note_has_one_line_for_an_operator_and_days(self):
        rows = [{"route": "4S", "operator": "TransportConnect", "days": "Mon-Sat", "onDemand": True},
                {"route": "15B", "operator": "TransportConnect", "days": "Mon-Sat", "onDemand": True},
                {"route": "59S", "operator": "Hunts Coaches", "days": "", "onDemand": True},
                {"route": "101", "operator": "Whippet", "days": "Daily"}]           # left off for another reason
        self.assertEqual(od.note_lines(rows), ["4S and 15B (TransportConnect), Mon-Sat: book before you travel",
                                               "59S (Hunts Coaches): book before you travel"])
        self.assertEqual(od.note_lines(None), [])

    def test_the_note_carries_them_after_the_registers_own(self):
        n = dt.feed_lacks_notes([{"line": "Dial-a-Ride (FACT)"}], "Tallington", ["4S: book before you travel"])
        self.assertEqual([p["text"] for p in n[0]["then"]], ["Dial-a-Ride (FACT)", "4S: book before you travel"])
        self.assertEqual(len(dt.feed_lacks_notes(None, "Tallington", ["4S: book before you travel"])), 1)

    def test_the_drop_reaches_the_note(self):
        self.assertRegex(census._read(bt.__file__), r'"onDemand":True\} if why==BOOKED')
        self.assertRegex(census._read(dt.__file__), r'on_demand\.note_lines\(left_off\)')


class OneCompanyIsHeadedToo(unittest.TestCase):
    """Ramsey's buses are all Dews, and its sheet never said so (Peter, 17 December 2026)."""

    def test_the_heading_is_asked_for_whenever_there_is_an_operator(self):
        self.assertTrue(re.search(r'if draft\.get\("operators"\):\n\s+draft\.setdefault\("panelGroups", "ifRoom"\)',
                                  census._read(dt.__file__)))


if __name__ == "__main__":
    unittest.main()
