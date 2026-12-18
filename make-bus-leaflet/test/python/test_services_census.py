"""S1's two T4 faults, and the services census that would have caught them.

T4 (buses-data plan, "T4: the result, 30 November" 2026) built sixty random places
and four of the 33 pairs that reached S5 were FALSE, every one a sheet drawn right
from the wrong list of services, and every one green on every check:

  * S1 read services off a few nine-character ATCO blocks, so a route calling only at
    another block's stops was never considered (Saffron Walden's 301 and 7, Darfield's
    X19). bootstrap_town.py and scaffold_town.py now read them off every stop in the
    town's circle, and draft_town.py's chains look in the same circle.
  * The 28-day expiry rule read an operator's publication horizon as a withdrawal
    (Sonning Common's 25, Reading Buses, every route ending 24 December to 1 January).
    publication_horizon.py now tells the two apart where the feed can.
  * And services_census.py compares S1's record with every live route calling within
    1 km of the centre, and refuses a build that loses one -- which on T4's builds as
    built refused all four false pairs (Wooler too, whose 464 is a date-listed
    Borders Buses service the horizon rule rightly cannot vouch for).

The fixture below is one feed holding each of those shapes, at known distances from
a centre at (52.0, 0.0): 0.009 degrees of latitude is very nearly 1 km.
"""
import json
import os
import sqlite3
import unittest

import _engine
import _stubs

ph = _engine.load("publication_horizon")
census = _engine.load("services_census")
bt = _engine.load("bootstrap_town")
dt = _engine.load("draft_town")

CENTRE = (52.0, 0.0)
TODAY = "20261130"

# stop: (id, name, lat)  -- all on longitude 0
A = ("150043005001", "High Street", 52.0018)      # 0.20 km, the dominant block
B = ("150043010002", "Hatherley Court", 52.0045)  # 0.50 km, another block
C = ("1500FARSTOP1", "Far Lane", 52.0135)         # 1.50 km, outside the census
D = ("1500ELSEWHER", "Elsewhere", 52.2)           # 22 km, filler routes only


def _feed(path):
    stops = [{"stop_id": s[0], "stop_name": s[1], "stop_lat": str(s[2]), "stop_lon": "0.0"}
             for s in (A, B, C, D)]
    agency = [{"agency_id": "OP1", "agency_name": "Big Op"},
              # the same operator under a second id: BODS does this, and the share
              # must be counted over the NAME
              {"agency_id": "OP1b", "agency_name": "Big Op"},
              {"agency_id": "OP2", "agency_name": "Mixed Op"},
              {"agency_id": "OP3", "agency_name": "Tiny Op"}]
    routes, trips, times, cal, cdates = [], [], [], [], []

    def route(rid, short, agency_id, calls, end=None, dates=None, n=1):
        routes.append({"route_id": rid, "agency_id": agency_id, "route_short_name": short})
        svc = "S" + rid
        for k in range(n):
            tid = "T" + rid + ("" if k == 0 else f"-{k}")
            trips.append({"route_id": rid, "service_id": svc, "trip_id": tid,
                          "trip_headsign": short, "direction_id": "0"})
            for i, s in enumerate(calls):
                times.append({"trip_id": tid, "stop_id": s[0], "stop_sequence": str(i + 1)})
        if end:
            cal.append(_stubs.every_day(svc, start="20260101", end=end))
        for d in dates or ():
            cdates.append({"service_id": svc, "date": d, "exception_type": "1"})

    route("r1", "1", "OP1", [A, D], end="20271231", n=3)        # live, listed, the busiest
    route("r301", "301", "OP2", [B, C], end="20271231")         # live, another block
    route("r25", "25", "OP1", [A, D], end="20261224")           # Big Op's horizon
    route("r464", "464", "OP2", [A, D], dates=["20261201", "20261224"])  # date-listed
    route("rold", "OLD", "OP2", [A, D], end="20261101")         # ran out
    route("rfar", "FAR", "OP2", [C, D], end="20271231")         # outside 1 km
    route("rtiny", "T1", "OP3", [A, D], end="20261220")         # one-route operator
    # Big Op publishes its network to Christmas: four more routes, one under its second id
    for i, end in enumerate(("20261218", "20261220", "20261225", "20270101")):
        route(f"rbig{i}", f"B{i}", "OP1b" if i == 3 else "OP1", [D, D], end=end)
    # Mixed Op runs most of its network well into 2027
    for i in range(4):
        route(f"rmix{i}", f"M{i}", "OP2", [D, D], end="20270827")
    return _stubs.gtfs_db(path, {"agency": agency, "stops": stops, "routes": routes,
                                 "trips": trips, "stop_times": times, "calendar": cal,
                                 "calendar_dates": cdates})


class _Feed(unittest.TestCase):
    def setUp(self):
        self.dir = _stubs.scratch("census-")
        self.db = _feed(os.path.join(self.dir, "feed.sqlite"))
        self.con = sqlite3.connect(self.db)
        self.cur = self.con.cursor()

    def tearDown(self):
        self.con.close()


class HorizonOf(unittest.TestCase):
    def test_go_north_east_shape_is_a_horizon(self):
        # 130 routes, 127 ending 18-25 December, three later
        ends = ["2026121%d" % (8 + i % 2) for i in range(60)] + ["202612%d" % (20 + i % 6) for i in range(67)] \
            + ["20270601"] * 3
        ok, share, n = ph.horizon_of(ends, "20261224")
        self.assertTrue(ok)
        self.assertGreater(share, 0.9)
        self.assertEqual(n, 130)

    def test_one_route_of_many_ending_is_a_withdrawal(self):
        ends = ["20271003"] * 133 + ["20261219"]
        self.assertFalse(ph.horizon_of(ends, "20261219")[0])

    def test_exactly_half_is_not_most(self):
        self.assertFalse(ph.horizon_of(["20261224"] * 2 + ["20270827"] * 2, "20261224")[0])

    def test_a_two_route_operator_cannot_say(self):
        self.assertFalse(ph.horizon_of(["20261224", "20261224"], "20261224")[0])

    def test_the_window_is_a_fortnight_either_side(self):
        ends = ["20261224", "20261210", "20270107", "20270827"]
        self.assertTrue(ph.horizon_of(ends, "20261224")[0])       # 3 of 4 within 14 days
        ends = ["20261224", "20261209", "20270108", "20270827"]
        self.assertFalse(ph.horizon_of(ends, "20261224")[0])      # 1 of 4

    def test_operators_are_split_as_gtfs_query_joins_them(self):
        self.assertEqual(ph.split_operators("Big Op / Mixed Op"), ["Big Op", "Mixed Op"])
        self.assertEqual(ph.split_operators(""), [])


class Horizons(_Feed):
    def test_big_ops_christmas_end_is_its_horizon_counted_across_both_ids(self):
        h = ph.Horizons(self.cur).at("Big Op", "20261224", TODAY)
        self.assertIsNotNone(h)
        self.assertEqual(h["operator"], "Big Op")
        self.assertEqual(h["routes"], 6)     # r1, r25 and four fillers, one under OP1b
        self.assertEqual(h["share"], round(5 / 6, 2))

    def test_mixed_ops_date_listed_end_is_not(self):
        self.assertIsNone(ph.Horizons(self.cur).at("Mixed Op", "20261224", TODAY))

    def test_a_date_listed_route_is_counted_by_its_last_added_date(self):
        ends = ph.operator_route_ends(self.cur, ["Mixed Op"])["Mixed Op"]
        self.assertIn("20261224", ends)

    def test_a_horizon_in_the_past_is_a_withdrawal_that_happened(self):
        self.assertIsNone(ph.Horizons(self.cur).at("Big Op", "20261224", "20261225"))

    def test_any_one_operator_of_a_joint_route_can_carry_it(self):
        self.assertIsNotNone(ph.Horizons(self.cur).at("Mixed Op / Big Op", "20261224", TODAY))


class DropUndrawableAtTheHorizon(_Feed):
    def _drop(self, routes):
        stops = bt.in_town_stops(self.cur, CENTRE[0], CENTRE[1], 1.6)
        ops = {"25": "Big Op", "464": "Mixed Op", "OLD": "Mixed Op", "1": "Big Op", "T1": "Tiny Op"}
        vt = {"25": "20261224", "464": "20261224", "OLD": "20261101", "1": "20271231", "T1": "20261220"}
        svcs = [{"route": r, "operator": ops[r], "validTo": vt[r]} for r in routes]
        kept, dropped = bt.drop_undrawable(self.cur, svcs, stops, 28, 1.6, centre=CENTRE, today=TODAY)
        return [s["route"] for s in kept], dict(dropped)

    def test_sonning_commons_25_is_kept_because_its_operator_publishes_to_christmas(self):
        kept, dropped = self._drop(["1", "25"])
        self.assertEqual(kept, ["1", "25"])
        self.assertEqual(dropped, {})

    def test_a_route_ending_off_its_operators_horizon_is_still_dropped_and_says_why(self):
        kept, dropped = self._drop(["464"])
        self.assertEqual(kept, [])
        self.assertIn("not at a date most of its operator's routes end on", dropped["464"])

    def test_a_route_that_has_run_out_is_dropped_whatever_its_operator_does(self):
        kept, dropped = self._drop(["OLD"])
        self.assertIn("ran out on 20261101", dropped["OLD"])

    def test_a_one_route_operator_is_not_given_the_benefit(self):
        kept, dropped = self._drop(["T1"])
        self.assertIn("T1", dropped)

    def test_the_rule_still_turns_off(self):
        stops = bt.in_town_stops(self.cur, CENTRE[0], CENTRE[1], 1.6)
        kept, dropped = bt.drop_undrawable(self.cur, [{"route": "464", "operator": "Mixed Op",
                                                       "validTo": "20261224"}],
                                           stops, -1, 1.6, centre=CENTRE, today=TODAY)
        self.assertEqual(dropped, [])


class Census(_Feed):
    def _take(self):
        return {c["route"]: c for c in census.take(self.cur, CENTRE, 1.0, 28, TODAY)}

    def test_it_finds_every_route_within_a_kilometre_whatever_its_block(self):
        got = self._take()
        self.assertEqual(sorted(got), sorted(["1", "301", "25", "464", "OLD", "T1"]))
        self.assertNotIn("FAR", got)
        self.assertAlmostEqual(got["301"]["nearestKm"], 0.5, places=2)
        self.assertIn("150043010002", got["301"]["nearestStop"])

    def test_live_means_it_runs_today_or_later(self):
        got = self._take()
        self.assertTrue(got["1"]["live"])
        self.assertTrue(got["25"]["live"])
        self.assertTrue(got["464"]["live"])     # undecidable is not dead
        self.assertFalse(got["OLD"]["live"])

    def test_the_horizon_explains_and_does_not_decide(self):
        got = self._take()
        self.assertIn("publication horizon", got["25"]["why"])
        self.assertIn("a person must", got["464"]["why"])

    def test_no_stop_in_reach_is_None_not_an_empty_pass(self):
        self.assertIsNone(census.take(self.cur, (50.0, 0.0), 1.0, 28, TODAY))

    def test_compare_names_the_lost_and_how_s1_lost_them(self):
        rec = {"services": [{"route": "1"}, {"route": "25"}, {"route": "T1"}],
               "notOnLeaflet": [{"route": "464", "source": "gtfs", "reason": "its registration runs out"}]}
        listed, decided, lost, _ending = census.compare(census.take(self.cur, CENTRE, 1.0, 28, TODAY), rec)
        self.assertEqual(sorted(c["route"] for c in listed), ["1", "25", "T1"])
        self.assertEqual(decided, [])
        by = {c["route"]: c["s1"] for c in lost}
        self.assertEqual(sorted(by), ["301", "464"])
        self.assertEqual(by["301"], "not in S1's record at all")
        self.assertIn("dropped by S1: its registration runs out", by["464"])

    def test_a_persons_decision_is_not_a_loss(self):
        rec = {"services": [{"route": r} for r in ("1", "25", "T1", "301")],
               "notOnLeaflet": [{"route": "464", "source": "peter", "reason": "withdrawn, per operator"}]}
        listed, decided, lost, _ending = census.compare(census.take(self.cur, CENTRE, 1.0, 28, TODAY), rec)
        self.assertEqual(lost, [])
        self.assertEqual([c["route"] for c in decided], ["464"])


class Ending(_Feed):
    """Engine 1.2.12 (buses-data plan item 15): a minor route the expiry rule dropped is left off
    and named, not lost; one making half or more of the busiest route's trips still refuses.
    Route 1, the busiest, makes 3 trips here and 464 makes 1."""

    EXPIRY = {"route": "464", "source": "gtfs", "expiring": True,
              "reason": "its registration runs out on 20261224 -- inside the 28-day horizon"}

    def _compare(self, nol, services=("1", "25", "T1", "301"), trips=None):
        got = census.take(self.cur, CENTRE, 1.0, 28, TODAY)
        for c in got:
            if trips and c["route"] in trips:
                c["trips"] = trips[c["route"]]
        return census.compare(got, {"services": [{"route": r} for r in services], "notOnLeaflet": nol})

    def test_the_census_counts_trips_and_marks_a_date_inside_the_window(self):
        got = {c["route"]: c for c in census.take(self.cur, CENTRE, 1.0, 28, TODAY)}
        self.assertEqual(got["1"]["trips"], 3)
        self.assertEqual(got["464"]["trips"], 1)
        self.assertTrue(got["464"]["ending"])
        self.assertTrue(got["25"]["ending"])      # kept by S1 at its horizon, so listed anyway
        self.assertFalse(got["1"]["ending"])
        self.assertFalse(got["OLD"]["ending"])    # ran out: not live at all

    def test_a_minor_route_the_expiry_rule_dropped_is_ending_not_lost(self):
        listed, decided, lost, ending = self._compare([self.EXPIRY])
        self.assertEqual(lost, [])
        self.assertEqual(decided, [])
        self.assertEqual([c["route"] for c in ending], ["464"])

    def test_the_busiest_route_is_never_left_off(self):
        listed, decided, lost, ending = self._compare([self.EXPIRY], trips={"464": 9})
        self.assertEqual(ending, [])
        self.assertEqual([c["route"] for c in lost], ["464"])
        self.assertIn("it makes 9 trips here and the busiest route 9, so it is not minor", lost[0]["s1"])

    def test_a_route_nearly_as_busy_as_the_busiest_is_not_minor(self):
        # Aintree on the 27 November 2026 feed: the 20 made 319 trips beside the 21's 321
        listed, decided, lost, ending = self._compare([self.EXPIRY], trips={"464": 2})
        self.assertEqual(ending, [])
        self.assertEqual([c["route"] for c in lost], ["464"])

    def test_a_tie_for_busiest_counts_as_busiest(self):
        listed, decided, lost, ending = self._compare([self.EXPIRY], trips={"464": 3})
        self.assertEqual(ending, [])
        self.assertEqual([c["route"] for c in lost], ["464"])

    def test_a_persons_decision_still_wins(self):
        listed, decided, lost, ending = self._compare([{**self.EXPIRY, "source": "peter"}])
        self.assertEqual(([c["route"] for c in decided], ending, lost), (["464"], [], []))

    def test_any_other_automatic_drop_is_still_lost(self):
        nol = [{k: v for k, v in self.EXPIRY.items() if k != "expiring"}]
        listed, decided, lost, ending = self._compare(nol)
        self.assertEqual(([c["route"] for c in lost], ending), (["464"], []))

    def test_a_route_missing_from_the_record_is_lost_even_if_ending(self):
        listed, decided, lost, ending = self._compare([])
        self.assertEqual(([c["route"] for c in lost], ending), (["464"], []))

    def test_run_passes_and_prints_the_line_busmaps_reads(self):
        s1 = os.path.join(self.dir, "S1")
        os.makedirs(s1)
        _stubs.write_json(os.path.join(s1, "verified-services.json"),
                          {"services": [{"route": r} for r in ("1", "25", "T1", "301")],
                           "notOnLeaflet": [self.EXPIRY]})
        _stubs.write_json(os.path.join(s1, "routes.draft.json"), {"_near": [52.0, 0.0, 1.6]})
        code, rep, lines = census.run(self.db, s1, today=TODAY)
        self.assertEqual(code, 0)
        self.assertEqual(rep["lost"], [])
        self.assertEqual(rep["ending"], [{"route": "464", "operators": "Mixed Op", "validTo": "20261224"}])
        self.assertIn("  ENDING 464 (Mixed Op): ends 20261224, not drawn; 1 trips here, the busiest route has 3",
                      lines)

    def test_the_note_says_what_the_data_says(self):
        self.assertEqual(dt.ending_lines([{"route": "631", "operators": "Carousel Buses", "validTo": "20261218"}]),
                         ["631 (Carousel Buses): the bus data lists it only until 18 December 2026"])
        self.assertEqual(dt.ending_lines([{"route": "9", "operators": "", "validTo": "20270101"}]),
                         ["9: the bus data lists it only until 1 January 2027"])
        self.assertEqual(dt.ending_lines([]), [])
        # Hoylake's five school buses: one line per operator and date
        self.assertEqual(dt.ending_lines([{"route": r, "operators": "Al's Coaches", "validTo": "20261218"}
                                          for r in ("614", "629", "632")]
                                         + [{"route": "656", "operators": "Stagecoach", "validTo": "20261218"}]),
                         ["614, 629 and 632 (Al's Coaches): the bus data lists them only until 18 December 2026",
                          "656 (Stagecoach): the bus data lists it only until 18 December 2026"])
        note = dt.feed_lacks_notes([], "Beaconsfield", dt.ending_lines(
            [{"route": "631", "operators": "Carousel Buses", "validTo": "20261218"}]))
        self.assertEqual(note[0]["text"], "Also serving Beaconsfield, not on this map:")
        self.assertEqual([t["text"] for t in note[0]["then"]],
                         ["631 (Carousel Buses): the bus data lists it only until 18 December 2026"])

    def test_the_expiry_drop_and_only_it_is_flagged_in_the_s1_record(self):
        d = _stubs.scratch("census-s1-")
        gs = os.path.join(d, "gtfs-services.json")
        _stubs.write_json(gs, {"services": [{"route": r} for r in ("1", "464", "FAR")]})
        out = os.path.join(d, "verified-services.json")
        dt.build_verified_services(gs, out, [
            {"route": "464", "reason": "its registration runs out on 20261224", "expiring": True},
            {"route": "FAR", "reason": "no stop within 1.6 km of the centre"}])
        nol = {e["route"]: e for e in json.loads(census._read(out))["notOnLeaflet"]}
        self.assertTrue(nol["464"].get("expiring"))
        self.assertNotIn("expiring", nol["FAR"])


class CensusRun(_Feed):
    def _s1(self, services, near=True, report=None):
        s1 = os.path.join(self.dir, "S1")
        os.makedirs(s1, exist_ok=True)
        _stubs.write_json(os.path.join(s1, "verified-services.json"),
                          {"services": [{"route": r} for r in services]})
        if near:
            _stubs.write_json(os.path.join(s1, "routes.draft.json"), {"_near": [52.0, 0.0, 1.6]})
        if report:
            with open(os.path.join(s1, "bootstrap-report.md"), "w", encoding="utf-8") as fh:
                fh.write(report)
        return s1

    def test_a_lost_route_refuses_with_exit_1_and_names_it(self):
        code, rep, lines = census.run(self.db, self._s1(["1", "25", "T1", "464"]), today=TODAY)
        self.assertEqual(code, 1)
        self.assertEqual(rep["lost"], ["301"])
        self.assertTrue(any(ln.startswith("  LOST 301") for ln in lines))

    def test_every_live_route_listed_passes(self):
        code, rep, _ = census.run(self.db, self._s1(["1", "25", "T1", "464", "301"]), today=TODAY)
        self.assertEqual(code, 0)

    def test_the_centre_falls_back_to_bootstraps_report_line(self):
        s1 = self._s1(["1"], near=False, report="- Geocode: (manual centre)  ->  centre 52.00000, 0.00000\n")
        self.assertEqual(census.centre_of(s1), (52.0, 0.0))
        self.assertEqual(census.run(self.db, s1, today=TODAY)[0], 1)

    def test_it_cannot_tell_without_a_record_a_centre_or_a_stop(self):
        self.assertEqual(census.run(self.db, os.path.join(self.dir, "nowhere"), today=TODAY)[0], 2)
        self.assertEqual(census.run(self.db, self._s1(["1"], near=False), today=TODAY)[0], 2)
        self.assertEqual(census.run(self.db, self._s1(["1"]), centre=(50.0, 0.0), today=TODAY)[0], 2)


class ChainsWithinReach(_Feed):
    def test_a_route_at_another_blocks_stop_is_chained_when_the_circle_is_given(self):
        none = dt.gtfs_full_chains(self.db, ["301"], "150043005")
        self.assertEqual(none["301"]["directions"], [])
        town = dt.stops_within(self.db, CENTRE[0], CENTRE[1], 1.6)
        self.assertEqual(sorted(town), sorted([A[0], B[0], C[0]]))
        got = dt.gtfs_full_chains(self.db, ["301"], "150043005", town)
        self.assertEqual(got["301"]["directions"][0]["stops"], [B[0], C[0]])


class Wiring(unittest.TestCase):
    """The four joins a refactor could quietly undo: each is a line in a script
    that shells out, which no function test above reaches."""

    @staticmethod
    def _src(mod):
        return census._read(mod.__file__)

    def test_bootstrap_reads_services_off_the_circle_and_carries_it(self):
        src = self._src(bt)
        self.assertRegex(src, r'facts=gtfs_query\.query\(a\.db, near=near, town=a\.town\)')
        self.assertNotRegex(src, r'gtfs_query\.query\(a\.db, prefixes=')
        self.assertRegex(src, r'"_near":list\(near\)')

    def test_scaffold_pulls_s1_off_the_same_circle(self):
        src = census._read(os.path.join(_engine.ENGINE_DIR, "scaffold_town.py"))
        self.assertRegex(src, r'"--near", ",".join\(str\(x\) for x in near\)')

    def test_bootstrap_flags_only_the_expiry_drop(self):
        src = self._src(bt)
        self.assertRegex(src, r'f"\{EXPIRING\}\{when\} \{vt\}')
        self.assertRegex(src, r'\*\*\(\{"expiring":True\} if why\.startswith\(EXPIRING\) else \{\}\)')

    def test_draft_town_names_the_ending_routes_in_the_note(self):
        src = self._src(dt)
        self.assertRegex(src, r'ending = \(census or \{\}\)\.get\("ending", \[\]\)')
        self.assertRegex(src, r'on_demand\.note_lines\(left_off\) \+ ending_lines\(ending\)\)')

    def test_draft_town_refuses_at_s1_and_chains_within_reach(self):
        src = self._src(dt)
        self.assertRegex(src, r'if not routes:\s*\n\s*refuse_at_s1\(')
        self.assertRegex(src, r'services_census\.run\(a\.db, s1,')
        self.assertRegex(src, r'if census_code == 1:\s*\n\s*refuse_at_s1\(')
        # The stops within reach are named once (town_stops) and read twice since 13 Dec 2026:
        # by the chains and by through_routes(), which titles a route through the town.
        self.assertRegex(src, r'town_stops = stops_within\(a\.db, \*near\) if near else \(\)\s*\n')
        # The lost routes are chained too since 16 Dec 2026, for the page of the town they refuse,
        # and taken out again before anything is drawn.
        self.assertRegex(src, r'chains = gtfs_full_chains\(a\.db, list\(routes\) \+ lost, prefixes, town_stops\)')
        self.assertRegex(src, r'for r in lost:\s*\n\s*chains\.pop\(r, None\)')

    def test_refuse_at_s1_writes_the_review_and_exits_1(self):
        d = _stubs.scratch("census-refuse-")
        with self.assertRaises(SystemExit) as cm:
            dt.refuse_at_s1(d, "Castleside", "no services left to draw", ["every route dropped"])
        self.assertEqual(cm.exception.code, 1)
        body = census._read(os.path.join(d, "DRAFT-REVIEW.md"))
        self.assertIn("REFUSED at S1 (no services left to draw)", body)
        self.assertIn("- every route dropped", body)


if __name__ == "__main__":
    unittest.main()
