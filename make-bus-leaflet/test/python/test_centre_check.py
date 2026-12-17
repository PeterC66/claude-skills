"""centre_check.py: a place's centre from its name, the ONS centroid checked against it.

The rule was proved on the trial's five samples (buses-data plan "Every English town,
unattended", the fifth sample, 1 Dec 2026) and moved into the engine so draft_town.py --ons
runs it. Each place in the fixture below is one branch of the rule, and each is a fault the
samples met:

  * Agreeton -- the ONS point is among its own stops, so it is kept.
  * Movesby -- the ONS point is in a neighbouring locality (Bedlington's centroid at
    Bedlington Station) and the name's own stops are 2 km away, so it moves there.
  * Closeby -- the same, but the name's stops are 0.5 km away, inside the anchor search, so
    the point is kept.
  * Hardwick -- the only locality of the name is in ANOTHER DISTRICT (the fourth sample's
    false pair, 36.5 km to Banbury): refused, never moved.
  * Farton -- the only locality of the name is in the district but 10 km off: refused.
  * Nowhere -- no locality of the name at all: the ONS point is kept, and the answer says so.
  * Midford -- "Midford" and "Midford Town Centre" both exist: the Town Centre child wins.
  * Bigtown -- 121 stops spread over 7 km (Nuneaton's shape): centred on its bus station,
    2 km from a centroid that agreed with the name; with no bus database, reported and kept.
  * King's Holt -- NaPTAN files it as "Kings Holt" (King's Lynn, Newcastle-under-Lyme): found.
  * Newton-le-Wood -- the exact name is another district's, the town's own is "Newton Le Wood"
    (Newton-le-Willows): moved there, not refused.
  * Stray-on-Wold -- the only match is a two-stop locality (Newark-on-Trent): not taken.
  * Far-Holt -- the only match is in another district: not taken.
  * Twin-Holt -- the exact name is usable, so the bigger looser match is not looked at.

0.009 degrees of latitude is very nearly 1 km.
"""
import contextlib
import csv
import io
import os
import sqlite3
import tempfile
import unittest

import _engine
import _stubs

cc = _engine.load("centre_check")
dt = _engine.load("draft_town")

NORTH, OTHER = "Northshire", "Otherdale"


def _cluster(code, name, lat, lon, n=5, step=0.0003):
    return [(f"{code}{i:03d}", f"{name} Stop {i}", code, name, lat + step * i, lon) for i in range(n)]


STOPS = (
    _cluster("AGR", "Agreeton", 52.0, 0.0)
    + _cluster("CHI", "Childham", 52.1, 0.0) + _cluster("MOV", "Movesby", 52.118, 0.0)
    + _cluster("NEX", "Nextdoor", 52.15, 0.0) + _cluster("CLO", "Closeby", 52.1545, 0.0)
    + _cluster("YEL", "Yelford", 52.2, 0.0) + _cluster("HAR", "Hardwick", 52.227, 0.0)
    + _cluster("OAK", "Oakley", 52.3, 0.0) + _cluster("FAR", "Farton", 52.39, 0.0)
    + _cluster("ROD", "Roadside", 52.45, 0.0) + _cluster("MID", "Midford", 52.43, 0.0)
    + _cluster("MTC", "Midford Town Centre", 52.475, 0.0)
    + _cluster("KNE", "Kingsneighbour", 53.0, 0.0) + _cluster("KIN", "Kings Holt", 53.018, 0.0, 12)
    + _cluster("WNE", "Woodneighbour", 53.1, 0.0) + _cluster("WNO", "Newton-le-Wood", 53.127, 0.0, 12)
    + _cluster("WYE", "Newton Le Wood", 53.082, 0.0, 12)
    + _cluster("SNE", "Strayneighbour", 53.2, 0.0) + _cluster("STR", "Stray On Wold", 53.218, 0.0, 2)
    + _cluster("FNE", "Farneighbour", 53.3, 0.0) + _cluster("FHO", "Far Holt", 53.327, 0.0, 12)
    + _cluster("TNE", "Twinneighbour", 53.4, 0.0) + _cluster("TEX", "Twin-Holt", 53.418, 0.0)
    + _cluster("TLO", "Twin Holt", 53.382, 0.0, 12)
    # Bigtown: an 11 x 11 grid 0.006 degrees (about 0.67 km) apart, centred on the ONS point
    + [(f"BIG{i:02d}{j:02d}", f"Bigtown Road {i}-{j}", "BIG", "Bigtown", 52.6 + 0.006 * (i - 5),
        0.5 + 0.0098 * (j - 5)) for i in range(11) for j in range(11)]
)
HUB = ("BIGBUSSTN", "Bigtown Bus Station", "BIG", "Bigtown", 52.618, 0.5)   # 2.0 km north
STOPS = STOPS + [HUB]

IPN = [(52.0, 0.0, NORTH), (52.1, 0.0, NORTH), (52.118, 0.0, NORTH), (52.15, 0.0, NORTH),
       (52.2, 0.0, NORTH), (52.2276, 0.0, OTHER), (52.3, 0.0, NORTH), (52.39, 0.0, NORTH),
       (52.45, 0.0, NORTH), (52.6, 0.5, NORTH),
       (53.0, 0.0, NORTH), (53.018, 0.0, NORTH), (53.082, 0.0, NORTH), (53.1, 0.0, NORTH),
       (53.127, 0.0, OTHER), (53.2, 0.0, NORTH), (53.218, 0.0, NORTH), (53.3, 0.0, NORTH),
       (53.327, 0.0, OTHER), (53.382, 0.0, NORTH), (53.4, 0.0, NORTH), (53.418, 0.0, NORTH)]


def _fixtures(d):
    naptan = os.path.join(d, "naptan.sqlite")
    con = sqlite3.connect(naptan)
    con.execute("CREATE TABLE naptan (ATCOCode TEXT, CommonName TEXT, NptgLocalityCode TEXT, "
                "LocalityName TEXT, lat REAL, lon REAL, Status TEXT)")
    con.executemany("INSERT INTO naptan VALUES (?,?,?,?,?,?,'active')", STOPS)
    # an inactive stop of the name is not a stop: it must not make Nowhere a locality
    con.execute("INSERT INTO naptan VALUES ('NOW000','Nowhere Old Stop','NOW','Nowhere',52.8,0.0,'inactive')")
    con.commit(); con.close()
    ipn = os.path.join(d, "ipn.csv")
    with open(ipn, "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["place23nm", "lat", "long", "lad23nm"])
        for i, (la, lo, lad) in enumerate(IPN):
            w.writerow([f"Place {i}", la, lo, lad])
    gtfs = os.path.join(d, "bus.sqlite")
    busy = HUB[0]
    quiet = "BIG0505"
    stops = [{"stop_id": s[0], "stop_name": s[1], "stop_lat": str(s[4]), "stop_lon": str(s[5])}
             for s in (HUB, next(s for s in STOPS if s[0] == quiet))]
    routes, trips, times = [], [], []
    for rid, calls in (("r1", [busy, quiet]), ("r2", [busy]), ("r3", [busy])):
        routes.append({"route_id": rid, "agency_id": "OP", "route_short_name": rid.upper()})
        trips.append({"route_id": rid, "service_id": "S", "trip_id": "T" + rid,
                      "trip_headsign": rid, "direction_id": "0"})
        for i, s in enumerate(calls):
            times.append({"trip_id": "T" + rid, "stop_id": s, "stop_sequence": str(i + 1)})
    _stubs.gtfs_db(gtfs, {"agency": [{"agency_id": "OP", "agency_name": "Op"}], "stops": stops,
                          "routes": routes, "trips": trips, "stop_times": times,
                          "calendar": [_stubs.every_day("S")]})
    return naptan, ipn, gtfs


class CentreCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.naptan, cls.ipn, cls.gtfs = _fixtures(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cc._REG.clear(); cc._IPN.clear()
        cls.tmp.cleanup()

    def resolve(self, name, lat, lon, gtfs=True):
        return cc.resolve(self.naptan, name, lat, lon, NORTH, self.ipn, self.gtfs if gtfs else None)

    def test_an_ons_point_among_its_own_stops_is_kept(self):
        r = self.resolve("Agreeton", 52.0006, 0.0)
        self.assertEqual((r["source"], r["centre"]), ("ons", [52.0006, 0.0]))
        self.assertEqual(r["onsInOwnLocality"], "5/5")

    def test_an_ons_point_in_a_neighbour_moves_to_the_names_own_stops(self):
        r = self.resolve("Movesby", 52.1006, 0.0)
        self.assertEqual(r["source"], "name")
        self.assertEqual(r["centre"], [52.1186, 0.0])
        self.assertIn("Childham", r["why"])

    def test_a_name_centre_within_a_kilometre_is_not_worth_moving_to(self):
        r = self.resolve("Closeby", 52.1506, 0.0)
        self.assertEqual((r["source"], r["centre"]), ("ons", [52.1506, 0.0]))
        self.assertIn("within 1.0 km", r["why"])

    def test_a_name_found_only_in_another_district_is_refused_not_moved(self):
        # Hardwick, the fourth sample's false pair: moved 36.5 km to another district's
        # Hardwick and drawn clean. Here its namesake is 3 km off, so only the district refuses.
        r = self.resolve("Hardwick", 52.2006, 0.0)
        self.assertEqual((r["source"], r["centre"]), ("refused", None))
        self.assertIn(OTHER, r["why"])
        self.assertEqual(r["notOwn"][0]["district"], OTHER)

    def test_a_name_found_only_beyond_five_km_is_refused(self):
        r = self.resolve("Farton", 52.3006, 0.0)
        self.assertEqual(r["source"], "refused")
        self.assertIn("km from the ONS point", r["why"])

    def test_with_no_district_given_the_district_is_not_tested(self):
        r = cc.resolve(self.naptan, "Hardwick", 52.2006, 0.0, None, self.ipn, None)
        self.assertEqual(r["source"], "name")

    def test_no_locality_of_the_name_keeps_the_ons_point_and_says_so(self):
        r = self.resolve("Nowhere", 52.8, 0.0)
        self.assertEqual((r["source"], r["centre"]), ("ons", [52.8, 0.0]))
        self.assertEqual(r["why"], "no NaPTAN locality of this name")

    def test_a_town_centre_child_is_preferred_to_the_bare_name(self):
        r = self.resolve("Midford", 52.4506, 0.0)
        self.assertEqual(r["nameCentre"]["locality"], "Midford Town Centre")
        self.assertEqual(r["centre"], [52.4756, 0.0])

    def test_a_large_place_is_centred_where_its_buses_meet(self):
        # Nuneaton's shape: the centroid agrees with a locality that is the whole town.
        r = self.resolve("Bigtown", 52.6, 0.5)
        self.assertGreater(r["nameCentre"]["spread_km"], cc.SPREAD_KM)
        self.assertGreaterEqual(r["nameCentre"]["stops"], cc.LARGE_STOPS)
        self.assertEqual(r["source"], "hub")
        self.assertEqual(r["centre"], [HUB[4], HUB[5]])
        self.assertEqual((r["hub"]["stop"], r["hub"]["routes"]), (HUB[0], 3))

    def test_a_large_place_with_no_bus_database_is_reported_and_kept(self):
        r = self.resolve("Bigtown", 52.6, 0.5, gtfs=False)
        self.assertEqual((r["source"], r["centre"]), ("ons", [52.6, 0.5]))
        self.assertIn("no bus database", r["large"])

    def test_a_small_place_is_not_looked_at_for_a_hub(self):
        r = self.resolve("Agreeton", 52.0006, 0.0)
        self.assertNotIn("hub", r)
        self.assertNotIn("large", r)

    def test_a_name_spelt_without_its_apostrophe_is_found(self):
        r = self.resolve("King's Holt", 53.0006, 0.0)
        self.assertEqual((r["source"], r["nameCentre"]["code"]), ("name", "KIN"))
        self.assertTrue(r["looseName"])

    def test_a_name_whose_exact_match_is_elsewhere_is_found_by_the_other_spelling(self):
        r = self.resolve("Newton-le-Wood", 53.1006, 0.0)
        self.assertEqual((r["source"], r["nameCentre"]["code"]), ("name", "WYE"))

    def test_a_stray_two_stop_match_is_not_the_town(self):
        r = self.resolve("Stray-on-Wold", 53.2006, 0.0)
        self.assertEqual((r["source"], r["centre"], r["why"]),
                         ("ons", [53.2006, 0.0], "no NaPTAN locality of this name"))

    def test_the_looser_match_must_be_known_to_be_in_the_district(self):
        self.assertEqual(self.resolve("Far-Holt", 53.3006, 0.0)["source"], "ons")
        r = cc.resolve(self.naptan, "King's Holt", 53.0006, 0.0, None, self.ipn, None)
        self.assertEqual(r["source"], "ons")

    def test_a_usable_exact_match_is_never_passed_over_for_a_looser_one(self):
        r = self.resolve("Twin-Holt", 53.4006, 0.0)
        self.assertEqual(r["nameCentre"]["code"], "TEX")
        self.assertNotIn("looseName", r)

    def town(self, full_name, lat, lon, **rows):
        hand = {k.replace("_", " "): v for k, v in rows.items()}
        return cc.resolve_town(self.naptan, full_name, lat, lon, NORTH, self.ipn, self.gtfs, hand)

    def test_a_centre_chosen_by_hand_beats_the_rule_and_keeps_its_answer(self):
        r = self.town("Movesby", 52.1006, 0.0, Movesby={"lat": "52.1006", "lon": "0.001", "why": "where the buses are"})
        self.assertEqual((r["source"], r["centre"]), ("hand", [52.1006, 0.001]))
        self.assertIn("where the buses are", r["why"])
        self.assertEqual(r["ruleAnswer"]["source"], "name")

    def test_a_refused_town_is_given_its_centre_and_its_own_stops(self):
        r = self.town("Farton", 52.3006, 0.0, Farton={"lat": "52.39", "lon": "0", "why": "its high street"})
        self.assertEqual((r["source"], r["ruleAnswer"]["source"]), ("hand", "refused"))
        self.assertEqual(r["nameCentre"]["stops"], 5)

    def test_the_hand_file_is_read_by_the_full_name(self):
        row = {"lat": "52.0", "lon": "0.0", "why": "x"}
        self.assertEqual(self.town("Movesby (Northshire)", 52.1006, 0.0, Movesby=row)["source"], "name")

    def test_a_hand_centre_with_no_reason_is_refused(self):
        p = os.path.join(self.tmp.name, "noreason.csv")
        with open(p, "w", encoding="utf-8") as fh:
            fh.write("code,name,lat,lon,why\nE1,Movesby,52.1,0.0, \n")
        with self.assertRaises(ValueError) as cm:
            cc.read_hand(p)
        self.assertIn("Movesby", str(cm.exception))


class DraftTownChecksItsCentre(unittest.TestCase):
    """draft_town.py --ons: the check runs before the scaffold, and a refusal writes nothing."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.naptan, cls.ipn, cls.gtfs = _fixtures(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def call(self, town, ons, *more):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            got = dt.checked_centre(town, ons, NORTH, self.naptan, self.ipn, self.gtfs, *more)
        return got, buf.getvalue()

    def test_a_moved_centre_is_what_the_build_draws_round(self):
        (centre, answer), out = self.call("Movesby", "52.1006,0.0")
        self.assertEqual(centre, "52.1186,0.0")
        self.assertEqual(answer["source"], "name")
        self.assertIn("CENTRE {", out)

    def test_a_samples_bracketed_suffix_is_not_part_of_the_name(self):
        (centre, answer), _ = self.call("Movesby (Northshire)", "52.1006,0.0")
        self.assertEqual(answer["source"], "name")

    def test_a_refused_place_exits_1_before_anything_is_written(self):
        with self.assertRaises(SystemExit) as cm:
            self.call("Hardwick", "52.2006,0.0")
        self.assertEqual(cm.exception.code, 1)

    def test_a_refused_place_with_a_centre_chosen_by_hand_is_drawn_round_it(self):
        p = os.path.join(self.tmp.name, "hand.csv")
        with open(p, "w", encoding="utf-8") as fh:
            fh.write('code,name,lat,lon,why\nE1,Hardwick (Northshire),52.2276,0.0,"its green, by the pond"\n')
        (centre, answer), _ = self.call("Hardwick", "52.2006,0.0", p, "Hardwick (Northshire)")
        self.assertEqual((centre, answer["source"]), ("52.2276,0.0", "hand"))

    def test_a_hand_file_that_is_not_there_stops_the_build(self):
        with self.assertRaises(SystemExit) as cm:
            self.call("Movesby", "52.1006,0.0", os.path.join(self.tmp.name, "absent.csv"))
        self.assertIn("--centres", str(cm.exception))

    def test_a_missing_register_stops_the_build_rather_than_skipping_the_check(self):
        with self.assertRaises(SystemExit) as cm:
            dt.checked_centre("Movesby", "52.1006,0.0", NORTH, os.path.join(self.tmp.name, "absent.sqlite"),
                              self.ipn, self.gtfs)
        self.assertIn("NaPTAN register", str(cm.exception))


if __name__ == "__main__":
    unittest.main()
