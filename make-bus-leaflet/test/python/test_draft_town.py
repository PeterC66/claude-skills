"""draft_town.py -- the module that builds a whole town's draft with nobody watching.

WHY THIS MODULE AND NOT ANOTHER. It is the last Python file in `assets/` with no
suite of its own, and it is the one whose output a human is invited to TRUST: the
Tier-2 draft exists so a new town can be taken to a v1.0 sheet with no subjective
input, and DRAFT-REVIEW.md then tells a reviewer what still needs a person. A
reviewer reads that document for the things it says are uncertain, which means
anything this module gets confidently wrong is the half nobody is looking at.

THE COST IS RECORDED AND IT WAS PAID IN PUBLIC. On 2026-08-28 a member of the
public -- the first genuine report this project ever had -- found Whittlesey on
Ramsey's published external sheet, on the X31, which does not go there. Nominatim
at zoom=14 answers `town=Whittlesey` for Pondersbridge, Turves, Coates and
Eastrea alike, so five settlements resolved to one name. The fix was to ask
NaPTAN first, and the class docstring records both directions of the ordering
mistakes made getting there. Nothing in this repository can see that fault: the
sheet reproduces byte-for-byte for ever, every gate is green over it, and the
only reader who can tell is somebody standing at the stop.

WHAT IS ASSERTED, AND WHAT IS DELIBERATELY NOT. Every case here drives a real
`PlaceNamer` over a stub NaPTAN sqlite rather than a hand-written double, because
the NaPTAN-first rule IS the collaboration between the class and that table and a
double would assert it against itself -- `_stubs.naptan_db` builds its schema from
`naptan_build.py`'s own `COLUMNS` and `create_table`, so a fixture cannot declare
a column the real builder does not make. **No test here reaches the network, and
since buses-data plan T3a nothing in PlaceNamer could**: the fallback for a stop
NaPTAN does not know is the nearest point in a throwaway ONS Index of Place Names
CSV, and `TheFallbackIsTheNearestOnsPlace` asserts the module imports no urllib at
all. `NaptanIsAskedFirst` asserts the fallback is never consulted when NaPTAN
knows the stop, which is the property that keeps a name authoritative.

`main()` is not driven. It chains eleven subprocesses -- gtfs_query.py,
derive_intown.js, pull_roads.js, match_routes.js, complexity_score.js,
gen_internal.js, gen_external_radial.js, gtfs_duration.py, render.js -- against a
real feed and the Overpass API, so a test of it would be a test of those, and
the deciding functions it calls between them are every one of them reachable from
here. `overpass` is driven only for what it does with an answer or a refusal
(OA-339), through a replaced `overpass_fetch.fetch`; the retrying itself is
`test_overpass_fetch.py`'s. `pois_query` builds a query string for a remote
service and is left with `test_module_load.py`, for the same reason
`test_gen_verification.py` leaves the created/modified stamps alone: an assertion
on it would be an assertion on somebody else's server. `feature_query`'s railway
selection is the exception, because WHICH ways it asks for is our decision and
not the server's: Peter ruled on 2026-09-29 that sidings are never drawn unless a
map names one (buses-data OA-520), and `RailwayIsRunningLinesOnly` holds that.
"""
import io
import json
import shutil
import tempfile
import math
import os
import types
import unittest
import urllib.parse
import urllib.request

import _engine
import _stubs

dt = _engine.load("draft_town")


# The anchor every fixture below is measured from, and a longitude step that is
# roughly 2 km at this latitude -- chosen so the 1.0 km "never leaves town" floor
# sits well inside one step rather than on it.
ANCHOR = (52.4500, -0.1100)


def _at(east_steps):
    """A coordinate `east_steps` * ~2.05 km due east of the anchor."""
    return (ANCHOR[0], ANCHOR[1] + 0.03 * east_steps)


def _stop(atco, locality, parent=None, name=None, AdministrativeAreaCode=None):
    """One NaPTAN row, keyed by the real column names `_stubs` checks against."""
    row = {"ATCOCode": atco, "LocalityName": locality,
           "CommonName": name or locality}
    if parent:
        row["ParentLocalityName"] = parent
    if AdministrativeAreaCode:
        row["AdministrativeAreaCode"] = AdministrativeAreaCode
    return row


def _ipn_csv(rows):
    """A throwaway ONS Index of Place Names CSV, in the file's own cp1252, holding
    `rows` of (descnm, name, lat, lon) under the real file's column names."""
    path = os.path.join(_stubs.scratch("draft-town-ipn-"), "ipn.csv")
    with open(path, "w", encoding="cp1252", newline="") as fh:
        fh.write("placeid,place23nm,descnm,ctry23nm,cty23nm,lat,long\n")
        for i, (kind, name, la, lo, *county) in enumerate(rows):
            fh.write(f'{i},"{name}","{kind}","England","{county[0] if county else ""}",{la},{lo}\n')
    return path


def _namer(testcase, stops, ipn=None):
    """A real PlaceNamer over a throwaway NaPTAN sqlite holding exactly `stops`,
    and, if `ipn` rows are given, a throwaway ONS index for its fallback."""
    path = os.path.join(_stubs.scratch("draft-town-"), "naptan.sqlite")
    _stubs.naptan_db(path, stops)
    return dt.PlaceNamer(naptan_db=path, ipn_csv=_ipn_csv(ipn) if ipn is not None else None)


def _chain(*directions):
    """A route chain in the shape `gtfs_full_chains` returns."""
    return {"canonical": [{"stops": list(d)} for d in directions]}


# --------------------------------------------------------------------------
# The settlement name a stop gets, and where it comes from
# --------------------------------------------------------------------------
class NaptanIsAskedFirst(unittest.TestCase):
    """The rule the 2026-08-28 public report bought."""

    def setUp(self):
        self.namer = _namer(self, [
            _stop("0500HRAMS001", "Ramsey"),
            _stop("0500HPOND001", "Pondersbridge"),
            _stop("0500HTURV001", "Turves"),
        ])
        self.calls = []
        self.namer._lookup = lambda lat, lon: (self.calls.append((lat, lon))
                                               or ("Whittlesey", True))

    def test_a_known_stop_takes_naptans_answer(self):
        self.assertEqual(self.namer.name("0500HPOND001", *_at(3)), ("Pondersbridge", True))
        self.assertEqual(self.namer.name("0500HTURV001", *_at(4)), ("Turves", True))

    def test_no_stop_naptan_knows_is_geocoded_at_all(self):
        # The five-settlements-one-name fault can only come back through a call
        # that should not have happened, so the absence is the assertion.
        for atco in ("0500HRAMS001", "0500HPOND001", "0500HTURV001"):
            self.namer.name(atco, *_at(1))
        self.assertEqual(self.calls, [])

    def test_a_stop_naptan_does_not_know_falls_back(self):
        nm, ok = self.namer.name("9100UNKNOWN1", *_at(2))
        self.assertEqual((nm, ok), ("Whittlesey", True))
        self.assertEqual(len(self.calls), 1)

    def test_the_fallback_is_asked_once_per_stop(self):
        # Per STOP since T3a: the per-block cache existed to keep Nominatim under its
        # rate limit, and named every stop in a block from whichever was asked first.
        self.namer.name("9100UNKNOWNa", *_at(2))
        self.namer.name("9100UNKNOWNa", *_at(2))
        self.namer.name("9100UNKNOWNb", *_at(3))
        self.assertEqual(len(self.calls), 2)

    def test_an_unresolved_stop_keeps_its_own_identity_rather_than_none(self):
        self.namer._lookup = lambda lat, lon: (None, False)
        nm, ok = self.namer.name("9100NOWHERE1", *_at(2))
        self.assertFalse(ok)
        self.assertEqual(nm, "9100NOWHE")     # the 9-char key, so the draft still renders

    def test_tidy_unpoints_the_british_form(self):
        self.assertEqual(dt.PlaceNamer.tidy("St. Ives"), "St Ives")
        self.assertEqual(dt.PlaceNamer.tidy("St. Neots "), "St Neots")
        self.assertEqual(dt.PlaceNamer.tidy("Ramsey"), "Ramsey")

    def test_a_label_carries_the_doubt_rather_than_hiding_it(self):
        self.namer._lookup = lambda lat, lon: ("Somewhere", False)
        self.assertEqual(self.namer.label("0500HRAMS001", *_at(0)), "Ramsey")
        self.assertEqual(self.namer.label("9100UNKNOWN1", *_at(2)), "Somewhere <check>")


class TheTownAndItsOutskirts(unittest.TestCase):
    """`in_town` and `of_town` are LOCALITY questions, never string ones.

    Both directions are recorded faults. Testing `stop_id.startswith(atcoPrefix)`
    made Ramsey Heights, Ramsey St Marys, Ramsey Mereside and Ramsey Forty Foot
    read as "in town" -- and because the X31 loops out through Bury, Wistow and
    Upwood and comes BACK through the Ramsey ATCO block before leaving for good,
    "everything after the last in-town stop" then threw those three villages
    away. Ramsey End is the check on the other side: it reads like Ramsey and its
    NaPTAN parent is Warboys, so a name-prefix rule would have wrongly swallowed
    it.
    """

    def setUp(self):
        self.namer = _namer(self, [
            _stop("0500HRAMS001", "Ramsey"),
            _stop("0500HRAMS900", "Ramsey Heights", parent="Ramsey"),
            _stop("0500HRAMS901", "Ramsey St Marys", parent="Ramsey"),
            _stop("0500HRAME001", "Ramsey End", parent="Warboys"),
            _stop("0500HBURY001", "Bury"),
        ])

    def test_the_town_proper_is_in_town(self):
        self.assertIs(self.namer.in_town("0500HRAMS001", "Ramsey"), True)

    def test_the_towns_own_outlying_parts_are_not_in_town(self):
        # They share the ATCO block; the prefix test called all four "Ramsey".
        self.assertIs(self.namer.in_town("0500HRAMS900", "Ramsey"), False)
        self.assertIs(self.namer.in_town("0500HRAMS901", "Ramsey"), False)

    def test_those_parts_are_of_town_and_so_not_destinations(self):
        self.assertTrue(self.namer.of_town("0500HRAMS900", "Ramsey"))
        self.assertTrue(self.namer.of_town("0500HRAMS901", "Ramsey"))

    def test_the_town_itself_is_not_one_of_its_own_outskirts(self):
        self.assertFalse(self.namer.of_town("0500HRAMS001", "Ramsey"))

    def test_ramsey_end_reads_like_ramsey_and_belongs_to_warboys(self):
        self.assertIs(self.namer.in_town("0500HRAME001", "Ramsey"), False)
        self.assertFalse(self.namer.of_town("0500HRAME001", "Ramsey"))

    def test_an_unknown_stop_answers_none_so_the_caller_keeps_the_old_test(self):
        # None is not False here: `spoke_for_route` reads it as "NaPTAN cannot
        # say" and falls back to the ATCO prefix, which is the only reason a
        # town with a gappy register still gets a draft at all.
        self.assertIsNone(self.namer.in_town("9100UNKNOWN1", "Ramsey"))


class TheFallbackIsTheNearestOnsPlace(unittest.TestCase):
    """For a stop NaPTAN does not know (buses-data plan T3a, 30 Nov 2026).

    It was a Nominatim reverse-geocode, which failed silently under parallel builds
    and then refused outright, printing an ATCO code where a place name belongs. It
    is now the nearest ONS locality or built-up area, read from a file.
    """
    STOP = (52.4500, -0.1100)

    def namer(self, rows):
        return _namer(self, [], ipn=rows)

    def test_the_nearest_locality_or_built_up_area_is_the_answer(self):
        n = self.namer([("LOC", "Far End", 52.4700, -0.1100),      # ~2.2 km
                        ("BUA", "Near Town", 52.4560, -0.1100),    # ~0.7 km
                        ("LOC", "Middle", 52.4400, -0.1300)])      # ~1.8 km
        self.assertEqual(n._lookup(*self.STOP), ("Near Town", True))

    def test_a_parish_ward_or_district_is_never_the_answer_however_near(self):
        # The guard ADMIN and DISTRICT_CITY kept against Nominatim: Babraham's and
        # Wendens Ambo's sheets printed "West Suffolk" as a destination.
        n = self.namer([("PAR", "Whittlesey", 52.4501, -0.1100),
                        ("WD", "Ramsey Ward", 52.4502, -0.1100),
                        ("LAD", "West Suffolk", 52.4503, -0.1100),
                        ("LOC", "Pondersbridge", 52.4600, -0.1100)])
        self.assertEqual(n._lookup(*self.STOP), ("Pondersbridge", True))

    def test_beyond_the_confident_distance_the_name_carries_its_doubt(self):
        n = self.namer([("LOC", "Distant", 52.4800, -0.1100)])        # ~3.3 km
        self.assertEqual(n._lookup(*self.STOP), ("Distant", False))
        self.assertEqual(n.label("9100UNKNOWN1", *self.STOP), "Distant <check>")

    def test_with_nothing_near_there_is_no_answer(self):
        n = self.namer([("LOC", "Elsewhere", 53.5, -1.5)])
        self.assertEqual(n._lookup(*self.STOP), (None, False))
        self.assertEqual(n.label("9100UNKNOWN1", *self.STOP), "9100UNKNO <check>")

    def test_with_no_index_file_there_is_no_answer_and_no_network(self):
        n = dt.PlaceNamer(naptan_db=None, ipn_csv=os.path.join(_stubs.scratch("no-ipn-"), "absent.csv"))
        self.assertEqual(n._lookup(*self.STOP), (None, False))

    def test_the_files_own_encoding_is_read(self):
        n = self.namer([("LOC", "A' Chr\u00econ L\u00e0raic", 52.4510, -0.1100)])
        self.assertEqual(n._lookup(*self.STOP), ("A' Chr\u00econ L\u00e0raic", True))

    def test_the_point_is_unpointed_on_the_way_through(self):
        n = self.namer([("LOC", "St. Ives", 52.4510, -0.1100)])
        self.assertEqual(n._lookup(*self.STOP)[0], "St Ives")

    def test_a_point_across_a_grid_line_is_still_found(self):
        # The grid is 0.1 degree; the stop sits just south of 52.5, the place just north.
        n = self.namer([("LOC", "Over The Line", 52.5005, -0.1100)])
        self.assertEqual(n._lookup(52.4995, -0.1100), ("Over The Line", True))

    def test_the_module_has_no_way_left_to_reach_the_network(self):
        import ast
        tree = ast.parse(open(dt.__file__, encoding="utf-8").read())
        mods = {a.name.split(".")[0] for node in ast.walk(tree) if isinstance(node, ast.Import)
                for a in node.names}
        mods |= {node.module.split(".")[0] for node in ast.walk(tree)
                 if isinstance(node, ast.ImportFrom) and node.module}
        self.assertFalse(mods & {"urllib", "requests", "http"}, mods & {"urllib", "requests", "http"})


# --------------------------------------------------------------------------
# The external spoke: which places are printed, in what order, under what label
# --------------------------------------------------------------------------
class TheSpokeAndWhereItSaysItGoes(unittest.TestCase):

    def setUp(self):
        self.namer = _namer(self, [
            _stop("0500HRAMS001", "Ramsey"),
            _stop("0500HRAMS002", "Ramsey"),
            _stop("0500HRAMS900", "Ramsey Heights", parent="Ramsey"),
            _stop("0500HBURY001", "Bury"),
            _stop("0500HWIST001", "Wistow"),
            _stop("0500HUPWD001", "Upwood"),
            _stop("0500HWARB001", "Warboys"),
            _stop("0500HHUNT001", "Huntingdon"),
            _stop("0500HHUNT002", "Huntingdon"),
            _stop("0500HHART001", "Hartford", parent="Huntingdon"),
            _stop("0500HSAPL001", "Sapley", parent="Huntingdon"),
            _stop("0500HCHAT001", "Chatteris"),
            _stop("0500HSOME001", "Somersham"),
            _stop("0500HPIDL001", "Pidley"),
            _stop("0500HOLDH001", "Old Hurst"),
            _stop("0500HWOOD001", "Woodhurst"),
        ])
        self.ll = {
            "0500HRAMS001": _at(0), "0500HRAMS002": _at(0.05),
            "0500HRAMS900": _at(0.3),
            "0500HBURY001": _at(1), "0500HWIST001": _at(2),
            "0500HUPWD001": _at(3), "0500HWARB001": _at(4),
            "0500HHUNT001": _at(5), "0500HHUNT002": _at(7),
            "0500HHART001": _at(4.5), "0500HSAPL001": _at(4.8),
            "0500HCHAT001": (ANCHOR[0], ANCHOR[1] - 0.09),
            "0500HSOME001": _at(1.5), "0500HPIDL001": _at(2.5),
            "0500HOLDH001": _at(3.5), "0500HWOOD001": _at(4.2),
        }

    def _spoke(self, *directions):
        return dt.spoke_for_route(_chain(*directions), self.ll, "0500HRAMS",
                                  ANCHOR, self.namer, town="Ramsey")

    def test_the_farthest_direction_is_the_one_drawn(self):
        near = ["0500HRAMS001", "0500HBURY001"]
        far = ["0500HRAMS001", "0500HBURY001", "0500HWARB001"]
        self.assertEqual(self._spoke(near, far)["label"], "Warboys")
        self.assertEqual(self._spoke(far, near)["label"], "Warboys")

    def test_a_route_that_never_leaves_town_draws_no_spoke(self):
        self.assertIsNone(self._spoke(["0500HRAMS001", "0500HRAMS002"]))

    def test_a_direction_with_one_known_stop_is_not_a_direction(self):
        self.assertIsNone(self._spoke(["0500HRAMS001", "9100NOTINLL"]))

    def test_the_towns_own_outskirts_are_not_destinations(self):
        # Ramsey Heights carries ParentLocalityName=Ramsey, so it is an edge of
        # the town rather than somewhere the bus goes.
        sp = self._spoke(["0500HRAMS001", "0500HRAMS900", "0500HBURY001", "0500HWARB001"])
        self.assertEqual(sp["stops"], ["Bury", "Warboys"])

    def test_the_loop_out_through_the_villages_survives(self):
        # The X31 shape: the chain re-enters the Ramsey ATCO block at Ramsey
        # Heights AFTER Bury and Wistow. Under the ATCO-prefix test the last
        # "in town" stop was that one and both villages were thrown away.
        sp = self._spoke(["0500HRAMS001", "0500HBURY001", "0500HWIST001",
                          "0500HRAMS900", "0500HWARB001"])
        self.assertEqual(sp["stops"], ["Bury", "Wistow", "Warboys"])

    def test_the_terminus_is_where_the_chain_ends_not_the_last_new_name(self):
        # Recorded as Hartford -> Huntingdon -> Newtown -> Huntingdon: the
        # terminus is met early, so dedup-by-first-sighting labelled the spoke
        # with the place before it. Villages stand in for the suburbs here so
        # this case turns on the re-ordering alone.
        sp = self._spoke(["0500HRAMS001", "0500HBURY001", "0500HHUNT001",
                          "0500HWIST001", "0500HHUNT002"])
        self.assertEqual(sp["label"], "Huntingdon")
        self.assertEqual(sp["stops"], ["Bury", "Wistow", "Huntingdon"])

    def test_the_terminus_absorbs_its_own_suburbs(self):
        # Three suburbs before the town read as four separate destinations.
        sp = self._spoke(["0500HRAMS001", "0500HHART001", "0500HSAPL001", "0500HHUNT001"])
        self.assertEqual(sp["stops"], ["Huntingdon"])

    def test_a_suburb_of_somewhere_else_is_left_alone(self):
        sp = self._spoke(["0500HRAMS001", "0500HHART001", "0500HWARB001"])
        self.assertEqual(sp["stops"], ["Hartford", "Warboys"])

    def test_the_intermediates_are_thinned_to_the_drawn_maximum(self):
        # A GTFS chain passes through every hamlet on the road; Ramsey->St Ives
        # listed ten, which overflows the spoke and collides with its neighbour.
        sp = self._spoke(["0500HRAMS001", "0500HBURY001", "0500HSOME001",
                          "0500HWIST001", "0500HPIDL001", "0500HUPWD001",
                          "0500HOLDH001", "0500HWOOD001", "0500HWARB001"])
        self.assertEqual(len(sp["stops"]), dt.MAX_INTERMEDIATE + 1)
        self.assertEqual(sp["stops"][-1], "Warboys")

    def test_a_short_chain_is_not_thinned(self):
        sp = self._spoke(["0500HRAMS001", "0500HBURY001", "0500HWIST001", "0500HWARB001"])
        self.assertEqual(sp["stops"], ["Bury", "Wistow", "Warboys"])

    def test_a_through_service_reports_the_end_this_spoke_cannot_express(self):
        # Dropping it silently lost Chatteris off Ramsey's 303.
        sp = self._spoke(["0500HCHAT001", "0500HRAMS001", "0500HWARB001"])
        self.assertEqual(sp["label"], "Warboys")
        self.assertEqual(sp["otherEnd"], "Chatteris")

    def test_a_route_that_starts_in_town_reports_no_other_end(self):
        sp = self._spoke(["0500HRAMS001", "0500HBURY001", "0500HWARB001"])
        self.assertIsNone(sp["otherEnd"])

    def test_the_bearing_and_distance_describe_the_far_end(self):
        sp = self._spoke(["0500HRAMS001", "0500HWARB001"])
        self.assertIsInstance(sp["bearing"], int)
        self.assertTrue(80 <= sp["bearing"] <= 100, sp["bearing"])
        self.assertAlmostEqual(sp["far_km"], round(
            dt.km_between(ANCHOR[0], ANCHOR[1], *self.ll["0500HWARB001"]), 1))

    def test_an_unresolved_name_is_flagged_on_the_drawn_spoke(self):
        self.namer._lookup = lambda lat, lon: (None, False)
        self.ll["9100UNKNOWN1"] = _at(4)
        sp = self._spoke(["0500HRAMS001", "9100UNKNOWN1"])
        self.assertTrue(sp["label"].endswith(" <check>"), sp["label"])

    def test_with_no_town_the_atco_prefix_is_the_fallback_test(self):
        sp = dt.spoke_for_route(_chain(["0500HRAMS001", "0500HRAMS900", "0500HWARB001"]),
                                self.ll, "0500HRAMS", ANCHOR, self.namer, town=None)
        self.assertEqual(sp["stops"], ["Warboys"])


class TheTailsUnderInternalRoads(unittest.TestCase):
    """`termini_for_route` -- the place each drawn tail heads towards."""

    def setUp(self):
        self.namer = _namer(self, [
            _stop("0500HRAMS001", "Ramsey"),
            _stop("0500HWARB001", "Warboys"),
            _stop("0500HCHAT001", "Chatteris"),
            _stop("0500HHUNT001", "Huntingdon"),
            _stop("0500HHUNT002", "Huntingdon"),
        ])
        self.ll = {"0500HRAMS001": _at(0), "0500HWARB001": _at(4),
                   "0500HCHAT001": (ANCHOR[0], ANCHOR[1] - 0.09),
                   "0500HHUNT001": _at(5), "0500HHUNT002": _at(6)}

    def _termini(self, *stops):
        return dt.termini_for_route(_chain(list(stops)), self.ll, "0500HRAMS",
                                    self.namer, town="Ramsey")

    def test_both_out_of_town_ends_are_named(self):
        self.assertEqual(self._termini("0500HCHAT001", "0500HRAMS001", "0500HWARB001"),
                         {"start": "Chatteris", "end": "Warboys"})

    def test_a_tail_terminating_in_town_needs_no_key(self):
        self.assertEqual(self._termini("0500HRAMS001", "0500HWARB001"), {"end": "Warboys"})

    def test_two_ends_with_one_name_are_labelled_once(self):
        self.assertEqual(self._termini("0500HHUNT001", "0500HRAMS001", "0500HHUNT002"),
                         {"end": "Huntingdon"})

    def test_a_route_that_never_leaves_town_has_no_termini(self):
        self.assertIsNone(self._termini("0500HRAMS001"))

    def test_the_ends_are_the_drawn_directions_not_a_short_working_listed_first(self):
        # Washford's 28 (the fifth sample): a Taunton short working listed first never
        # enters town, so the line is drawn from the second direction and the ends must be
        # named from it too, or "to Taunton" lands on the Minehead end.
        chain = {"canonical": [{"stops": ["0500HHUNT001", "0500HWARB001"]},
                               {"stops": ["0500HCHAT001", "0500HRAMS001", "0500HWARB001"]}]}
        self.assertEqual(dt.termini_for_route(chain, self.ll, "0500HRAMS", self.namer, town="Ramsey"),
                         {"start": "Chatteris", "end": "Warboys"})

    def test_no_directions_at_all_is_none_rather_than_an_error(self):
        self.assertIsNone(dt.termini_for_route({}, self.ll, "0500HRAMS", self.namer, "Ramsey"))

    def test_the_drafted_block_asks_the_engine_to_honour_each_side(self):
        # termini_for_route's start/end are the drawn chain's, so the engine must not
        # move a label to the other tail's cut: Chard's 95 printed "to Merriott" on
        # the road to Taunton (buses-data phase1-zero-touch-rerun_2026-11-28.md)
        ir = dt.internal_roads_block({"95": {"start": "Taunton", "end": "Merriott"},
                                      "96A": {"start": "Yeovil"}}, {"96A"})
        self.assertIs(ir["terminiLiteral"], True)
        self.assertEqual(ir["termini"], {"95": {"start": "Taunton", "end": "Merriott"}})

    def test_the_drafted_block_names_the_ends_that_stop_on_the_sheet(self):
        # its termini are each end's own place, so an end on the sheet may print it:
        # Yatton's B1 and X10 ended at Worle and Wrington with no name (Phase 1b,
        # after claude-skills #412). A hand config never gets this key implicitly.
        ir = dt.internal_roads_block({"B1": {"start": "Worle", "end": "Bristol"}})
        self.assertIs(ir["sheetEndNames"], True)

    def test_the_drafted_block_cases_the_lines_it_draws(self):
        """St Ives' Somersham Road had a grey band for the five buses matched to it, round the two drawn."""
        self.assertIs(dt.internal_roads_block({})["caseDrawnLanes"], True)


# --------------------------------------------------------------------------
# What is merged, and what is only moved apart
# --------------------------------------------------------------------------
class OnlyTheVariantsThatReallyAreOneLine(unittest.TestCase):
    """`variant_families` proposes on the route NUMBER and decides on the MAP.

    Drawing 301/301S/301V/301X as four identically-routed coloured lines put four
    overprinted spokes and duplicated place labels on the first Ramsey draft, so
    they are grouped. But the operator's registration is a claim about paperwork,
    not about the road: at St Ives the feed declares 301S a pattern of 301 while
    the map draws 32 stops for 301S of which 3 are 301's. Accepting that and
    dropping 301S from the palette would have erased twenty-nine stops of real ink.
    So a proposal survives only if the town's own drawn stops and both spokes'
    destinations agree with it. Measured 2026-09-22; OA-436.
    """

    SPOKE = staticmethod(lambda label, stops=(): {"label": label, "stops": list(stops)})

    @staticmethod
    def PATHS(**routes):
        """{route: [cell index...]} -> routes_paths.json. One point per 0.001-degree
        cell, so a route's cell set is exactly the indices named."""
        return {"routes": {r: {"pts": [[52.0 + i * 0.001, 0.0] for i in idx]}
                           for r, idx in routes.items()}}

    # ---- what the route number is allowed to propose (no map given: all accepted)
    def test_declared_variants_group_under_their_lead(self):
        fam, rej = dt.variant_families([
            {"route": "301"},
            {"route": "301V", "possibleVariantOf": "301"},
            {"route": "301S", "possibleVariantOf": "301"},
        ])
        self.assertEqual(fam, {"301": ["301S", "301V"]})
        self.assertEqual(rej, [])

    def test_a_lead_the_town_does_not_run_groups_nothing(self):
        self.assertEqual(dt.variant_families([
            {"route": "9", "possibleVariantOf": "X9"}])[0], {})

    def test_a_route_is_not_a_variant_of_itself(self):
        self.assertEqual(dt.variant_families([
            {"route": "7", "possibleVariantOf": "7"}])[0], {})

    def test_no_declaration_merges_nothing(self):
        self.assertEqual(dt.variant_families([{"route": "46"}, {"route": "47"}])[0], {})

    def test_variants_group_even_though_the_feed_declares_nothing(self):
        """Chatteris carries ZIP2 and ZIP3 and no ZIP, so `possibleVariantOf` is
        empty and both drafted as separate routes. A human put them on one spoke."""
        self.assertEqual(dt.variant_families(
            [{"route": "ZIP2"}, {"route": "ZIP3"}, {"route": "302"}])[0],
            {"ZIP2": ["ZIP3"]})

    def test_variants_group_when_their_base_route_is_absent(self):
        self.assertEqual(dt.variant_families(
            [{"route": "301S"}, {"route": "301V"}, {"route": "301X"}])[0],
            {"301S": ["301V", "301X"]})

    # ---- and what it must NEVER propose, because the tail is the next number
    def test_two_numbers_in_a_range_are_not_a_family(self):
        """Ramsey's 303 and 305 share the stem "30", cover identical in-town stops
        AND both end at Huntingdon, so neither later test would catch them. They
        are distinct services: decollide_bearings spreads them, nothing merges
        them. The guard is that a digit after a digit is not a variant marker."""
        self.assertEqual(dt.variant_families([{"route": "303"}, {"route": "305"}])[0], {})
        self.assertEqual(dt.variant_families(
            [{"route": "400"}, {"route": "401"}])[0], {})

    def test_a_longer_number_is_not_a_variant_of_a_shorter_one(self):
        self.assertEqual(dt.variant_families([{"route": "9"}, {"route": "904"}])[0], {})

    # ---- the map decides
    def test_a_variant_whose_drawn_line_diverges_is_refused(self):
        """St Ives' 301S: 7% of its path is 301's and 36% of 301's is its."""
        fam, rej = dt.variant_families(
            [{"route": "301"}, {"route": "301S", "possibleVariantOf": "301"}],
            paths=self.PATHS(**{"301": range(0, 10), "301S": range(8, 30)}),
            dest={"301": self.SPOKE("Ramsey"), "301S": self.SPOKE("Ramsey")})
        self.assertEqual(fam, {})
        self.assertEqual(len(rej), 1)
        self.assertEqual(rej[0][1], "301S")
        self.assertIn("60%", rej[0][2])

    def test_a_variant_drawn_on_the_same_line_is_kept(self):
        fam, rej = dt.variant_families(
            [{"route": "301"}, {"route": "301V", "possibleVariantOf": "301"}],
            paths=self.PATHS(**{"301": range(0, 10), "301V": range(0, 10)}),
            dest={"301": self.SPOKE("Ramsey"), "301V": self.SPOKE("Ramsey")})
        self.assertEqual(fam, {"301": ["301V"]})
        self.assertEqual(rej, [])

    def test_the_overlap_must_hold_BOTH_ways(self):
        """Chatteris' ZIP3 is drawn entirely inside ZIP2 and ZIP2 runs on twice as
        far: 1.00 one way, 0.53 the other. complexity_score.js insists on mutual
        overlap so a short shuttle is not bundled into the trunk it shares a mile
        with -- and the live Chatteris sheet does draw ZIP2 and ZIP3 as two lines."""
        fam, rej = dt.variant_families(
            [{"route": "ZIP2"}, {"route": "ZIP3"}],
            paths=self.PATHS(ZIP2=range(0, 20), ZIP3=range(0, 10)),
            dest={"ZIP2": self.SPOKE("Ely"), "ZIP3": self.SPOKE("Ely")})
        self.assertEqual(fam, {})
        self.assertIn("BOTH ways", rej[0][2])

    def test_a_route_with_no_matched_path_is_left_alone_rather_than_bundled(self):
        fam, rej = dt.variant_families(
            [{"route": "301"}, {"route": "301V", "possibleVariantOf": "301"}],
            paths=self.PATHS(**{"301": range(0, 10)}),
            dest={"301": self.SPOKE("Ramsey"), "301V": self.SPOKE("Ramsey")})
        self.assertEqual(fam, {})
        self.assertIn("nothing", rej[0][2])

    def test_a_variant_heading_somewhere_else_is_refused(self):
        fam, rej = dt.variant_families(
            [{"route": "301"}, {"route": "301V", "possibleVariantOf": "301"}],
            paths=self.PATHS(**{"301": range(0, 10), "301V": range(0, 10)}),
            dest={"301": self.SPOKE("Ramsey", ["Warboys", "Ramsey"]),
                  "301V": self.SPOKE("March", ["Chatteris", "March"])})
        self.assertEqual(fam, {})
        self.assertIn("different service", rej[0][2])

    def test_a_short_working_of_the_lead_is_kept(self):
        """301X stops at Warboys and 301 calls at Warboys on its way to Ramsey, so
        301X is a short working of one line rather than a second one. Requiring the
        two labels to match outright refused this and left 301X its own colour."""
        fam, rej = dt.variant_families(
            [{"route": "301"}, {"route": "301X", "possibleVariantOf": "301"}],
            paths=self.PATHS(**{"301": range(0, 10), "301X": range(0, 10)}),
            dest={"301": self.SPOKE("Ramsey", ["Pidley", "Warboys", "Ramsey"]),
                  "301X": self.SPOKE("Warboys", ["Old Hurst", "Warboys"])})
        self.assertEqual(fam, {"301": ["301X"]})
        self.assertEqual(rej, [])

    def test_a_refusal_says_which_member_and_why(self):
        _, rej = dt.variant_families(
            [{"route": "301"}, {"route": "301S", "possibleVariantOf": "301"}],
            paths=self.PATHS(**{"301": range(0, 10), "301S": range(20, 30)}),
            dest={"301": self.SPOKE("Ramsey"), "301S": self.SPOKE("Ramsey")})
        lead, member, why = rej[0]
        self.assertEqual((lead, member), ("301", "301S"))
        self.assertTrue(why and len(why) > 20)


class TheS1RecordSaysWhatItWillNotDraw(unittest.TestCase):
    """`build_verified_services` moves an A5 drop into `notOnLeaflet[]` (OA-436).

    A route that is merely ABSENT from the S1 record is indistinguishable from one
    the feed never carried: the monthly refresh proposes it again every month and
    the reviewer has nothing to disagree with. `notOnLeaflet[]` is the estate's one
    spelling for "we know about this and deliberately do not draw it" -- the other
    three (verifiedNotDisplayed, notDisplayed, excluded) are read for ever and
    written never, which check-exclusion-fields.mjs enforces at commit time.
    """

    FEED = {"services": [{"route": "9", "operator": "Dews", "days": "Mon-Fri",
                          "termini": ["Bus Station"]},
                         {"route": "101", "operator": "Whippet", "days": "Sat & Sun",
                          "longName": "St Ives - Hunstanton", "termini": ["Travel Hub"]}]}
    DROP = [{"route": "101", "operator": "Whippet", "days": "Sat & Sun",
             "longName": "St Ives - Hunstanton",
             "reason": "its registration ran out on 20260913"}]

    def build(self, dropped):
        d = tempfile.mkdtemp()
        try:
            src = os.path.join(d, "gtfs-services.json")
            out = os.path.join(d, "verified-services.json")
            with open(src, "w", encoding="utf-8") as fh:
                json.dump(self.FEED, fh)
            kept = dt.build_verified_services(src, out, dropped)
            with open(out, encoding="utf-8") as fh:
                return kept, json.load(fh)
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_a_dropped_route_leaves_services_and_lands_in_notOnLeaflet(self):
        kept, rec = self.build(self.DROP)
        self.assertEqual(kept, ["9"])
        self.assertEqual([s["route"] for s in rec["services"]], ["9"])
        self.assertEqual([s["route"] for s in rec["notOnLeaflet"]], ["101"])

    def test_the_entry_carries_the_reason_it_was_dropped(self):
        _, rec = self.build(self.DROP)
        self.assertIn("20260913", rec["notOnLeaflet"][0]["reason"])
        self.assertTrue(rec["notOnLeaflet"][0]["servesTown"])
        self.assertEqual(rec["notOnLeaflet"][0]["source"], "gtfs")

    def test_nothing_dropped_writes_no_notOnLeaflet_key_at_all(self):
        kept, rec = self.build([])
        self.assertEqual(kept, ["9", "101"])
        self.assertNotIn("notOnLeaflet", rec)

    def test_no_deprecated_spelling_is_ever_written(self):
        _, rec = self.build(self.DROP)
        for old in ("verifiedNotDisplayed", "notDisplayed", "excluded"):
            self.assertNotIn(old, rec)


class TheOverlapReportTheReviewQuotes(unittest.TestCase):
    """`weak_family_rows` reads corridors_report.json's ACTUAL shape (OA-436).

    DRAFT-REVIEW.md item 14 promises "the engine's corridors_report.json flags
    these as weakly-overlapping". The code behind that sentence looked for
    `corridors[].overlap` and `corridors[].fraction`. The file has always carried
    `families[].members[].sharedFraction` and `families[].weakMembers[]`, so the
    lookup found nothing and the review printed "raised no warnings" next to a
    report flagging all three members of St Ives' 301 family. The fixture below is
    that real file, trimmed.
    """

    REAL = {"town": "St Ives", "sharedMin": 0.6,
            "families": [{"lead": "301", "routes": ["301", "301V", "301X"],
                          "members": [{"route": "301", "sharedFraction": 0.328,
                                       "weakestAgainst": "301V"},
                                      {"route": "301V", "sharedFraction": 0.075,
                                       "weakestAgainst": "301"},
                                      {"route": "301X", "sharedFraction": 0.337,
                                       "weakestAgainst": "301"}],
                          "weakMembers": ["301", "301V", "301X"]}]}

    def test_the_real_report_shape_produces_a_row_per_weak_member(self):
        rows = dt.weak_family_rows(self.REAL)
        self.assertEqual(len(rows), 3)
        self.assertTrue(all("301" in r for r in rows))
        self.assertIn("0.07", " ".join(rows))

    def test_a_family_that_really_co_runs_says_nothing(self):
        rows = dt.weak_family_rows(
            {"sharedMin": 0.6,
             "families": [{"lead": "AW1",
                           "members": [{"route": "AW1", "sharedFraction": 0.89},
                                       {"route": "AW1X", "sharedFraction": 1.0}],
                           "weakMembers": []}]})
        self.assertEqual(rows, [])

    def test_the_threshold_comes_from_the_report_not_from_a_copy_of_it(self):
        strict = dt.weak_family_rows(
            {"sharedMin": 0.95,
             "families": [{"lead": "A", "members": [{"route": "B",
                                                     "sharedFraction": 0.9}]}]})
        self.assertEqual(len(strict), 1)

    def test_an_empty_report_is_not_an_error(self):
        self.assertEqual(dt.weak_family_rows({}), [])
        self.assertEqual(dt.weak_family_rows({"families": []}), [])

    def test_a_member_flagged_only_in_weakMembers_is_still_reported(self):
        rows = dt.weak_family_rows(
            {"sharedMin": 0.6,
             "families": [{"lead": "301", "members": [], "weakMembers": ["301V"]}]})
        self.assertEqual(len(rows), 1)
        self.assertIn("301V", rows[0])


class TheEngineMeasureComputedEarly(unittest.TestCase):
    """`path_cells` reproduces complexity_score.js's cells, in S3 rather than S4.

    The report that measures a bundle is written in S4, after the bundle has been
    configured and drawn -- so it could only ever describe a bad bundle, never stop
    one. These numbers were checked against St Ives' own corridors_report.json on
    2026-09-22: 0.328 for 301 against 301V and 0.337 for 301 against 301X, out of
    both this code and the engine's.
    """

    @staticmethod
    def paths(**routes):
        return {"routes": {r: {"pts": [[52.0 + i * 0.001, 0.0] for i in idx]}
                           for r, idx in routes.items()}}

    def test_one_point_per_cell_gives_one_cell_each(self):
        cells = dt.path_cells(self.paths(A=range(0, 5)))
        self.assertEqual(len(cells["A"]), 5)

    def test_points_inside_one_cell_collapse_to_one(self):
        cells = dt.path_cells({"routes": {"A": {"pts": [[52.0, 0.0], [52.00001, 0.0],
                                                        [52.00002, 0.0]]}}})
        self.assertEqual(len(cells["A"]), 1)

    def test_an_empty_file_is_not_an_error(self):
        self.assertEqual(dt.path_cells({}), {})
        self.assertEqual(dt.path_cells({"routes": {}}), {})

    def test_overlap_is_reported_both_ways_round(self):
        cells = dt.path_cells(self.paths(A=range(0, 10), B=range(0, 5)))
        share = dt._co_run(cells, "B", "A")
        self.assertEqual(share, (1.0, 0.5))

    def test_a_route_with_no_path_has_no_overlap_to_report(self):
        cells = dt.path_cells(self.paths(A=range(0, 10)))
        self.assertIsNone(dt._co_run(cells, "B", "A"))


class TheEndIsNamedByItsTopParent(unittest.TestCase):
    """A bus to Southmead is a bus to Bristol (buses-data plan T3a, 30 Nov 2026).

    The national NaPTAN register names a city stop by its suburb, so the trial's
    sheets printed Bristol as "Southmead" and "Tyndalls Park", Torquay as "Shiphay",
    Nottingham as "Forest Fields". The END of a route is named by its settlement's
    top parent, by boarding_index.py's climb; a tick on the road out stays a suburb.
    """

    def setUp(self):
        self.namer = _namer(self, [
            _stop("TOWN001", "Yatton", AdministrativeAreaCode="009"),
            _stop("NAIL001", "Nailsea", AdministrativeAreaCode="009"),
            _stop("SMEA001", "Southmead", parent="Bristol", AdministrativeAreaCode="009"),
            _stop("TYND001", "Tyndalls Park", parent="Bristol", AdministrativeAreaCode="009"),
            _stop("BRIS001", "Bristol", AdministrativeAreaCode="009"),
            _stop("BATH001", "Bath", AdministrativeAreaCode="018"),
            # Two levels: Orchard Park -> Kings Hedges -> Cambridge, all in 071.
            _stop("ORCH001", "Orchard Park", parent="Kings Hedges", AdministrativeAreaCode="071"),
            _stop("KING001", "Kings Hedges", parent="Cambridge", AdministrativeAreaCode="071"),
            # Hull's Orchard Park has another parent, in another area: not this one.
            _stop("ORCH900", "Orchard Park", parent="Hull", AdministrativeAreaCode="026"),
            # Kings Hedges in 999 has no parent there, so a stop in 999 stops at it.
            _stop("ORCH999", "Orchard Park", parent="Kings Hedges", AdministrativeAreaCode="999"),
            # One name, two parents in one area: the climb trusts neither.
            _stop("CHUR001", "Church End", parent="Barton", AdministrativeAreaCode="071"),
            _stop("CHUR002", "Church End", parent="Comberton", AdministrativeAreaCode="071"),
            _stop("LANE001", "Lane End", parent="Church End", AdministrativeAreaCode="071"),
            _stop("NEED001", "Needingworth", parent="Holywell-cum-Needingworth",
                  AdministrativeAreaCode="071"),
            # The town's own deep suburb: Hillside -> Claverham -> Yatton.
            _stop("HILL001", "Hillside", parent="Claverham", AdministrativeAreaCode="009"),
            _stop("CLAV001", "Claverham", parent="Yatton", AdministrativeAreaCode="009"),
        ])
        self.ll = {"TOWN001": _at(0), "NAIL001": _at(1), "BRIS001": _at(3),
                   "SMEA001": _at(4), "TYND001": _at(3.5), "BATH001": _at(6),
                   "HILL001": _at(2)}

    def _spoke(self, *stops):
        return dt.spoke_for_route(_chain(stops), self.ll, ("TOWN",), ANCHOR,
                                  self.namer, town="Yatton")

    def test_a_suburb_at_the_end_is_named_by_its_town(self):
        sp = self._spoke("TOWN001", "NAIL001", "SMEA001")
        self.assertEqual(sp["label"], "Bristol")
        self.assertEqual(sp["stops"], ["Nailsea", "Bristol"])

    def test_two_suburbs_of_one_city_are_one_destination(self):
        self.assertEqual(self._spoke("TOWN001", "SMEA001")["label"],
                         self._spoke("TOWN001", "NAIL001", "TYND001")["label"])

    def test_a_city_already_on_the_road_moves_to_the_end_once(self):
        sp = self._spoke("TOWN001", "NAIL001", "BRIS001", "SMEA001")
        self.assertEqual(sp["stops"], ["Nailsea", "Bristol"])

    def test_a_suburb_on_the_road_stays_a_suburb(self):
        sp = self._spoke("TOWN001", "TYND001", "BATH001")
        self.assertEqual(sp["stops"], ["Tyndalls Park", "Bath"])

    def test_the_climb_goes_to_the_top(self):
        self.assertEqual(self.namer.terminus("ORCH001", 0, 0), ("Cambridge", True))

    def test_the_climb_stays_in_the_stops_own_area(self):
        self.assertEqual(self.namer.terminus("ORCH900", 0, 0), ("Hull", True))
        self.assertEqual(self.namer.terminus("ORCH999", 0, 0), ("Kings Hedges", True))

    def test_a_name_with_two_parents_is_not_climbed_through(self):
        self.assertEqual(self.namer.terminus("LANE001", 0, 0), ("Church End", True))

    def test_a_half_of_a_joint_parish_keeps_its_name(self):
        self.assertEqual(self.namer.terminus("NEED001", 0, 0), ("Needingworth", True))

    def test_never_the_town_the_sheet_is_drawn_for(self):
        self.assertEqual(self.namer.terminus("HILL001", 0, 0, town="Yatton"),
                         ("Hillside", True))
        self.assertEqual(self.namer.terminus("HILL001", 0, 0), ("Yatton", True))

    def test_the_internal_sheets_tail_says_the_town_too(self):
        ends = dt.termini_for_route(_chain(["SMEA001", "TOWN001", "BATH001"]),
                                    self.ll, "TOWN", self.namer, town="Yatton")
        self.assertEqual(ends, {"start": "Bristol", "end": "Bath"})


class ARoadBoxTooBigIsRefused(unittest.TestCase):
    """roads_box_km2 reads pull_roads.js's query box; Thetford's (the fourth sample)
    was 175 km square and is over MAX_ROADS_BOX_KM2, Billingborough's 1,772 km2 under."""

    def q(self, s, w, n, e):
        return f'[out:json][timeout:90];way["highway"~"^(primary)$"]({s},{w},{n},{e});out geom;'

    def test_thetfords_box_is_over_the_line_and_billingboroughs_under(self):
        thetford, wide = dt.roads_box_km2(self.q(51.05617, -1.25159, 52.63063, 1.30516))
        self.assertGreater(thetford, dt.MAX_ROADS_BOX_KM2)
        self.assertEqual(wide, "175 x 176 km")
        billingborough, _ = dt.roads_box_km2(self.q(52.6, -0.6, 53.0335, -0.0587))
        self.assertLess(billingborough, dt.MAX_ROADS_BOX_KM2)

    def test_a_query_with_no_box_stops_the_build(self):
        with self.assertRaises(SystemExit):
            dt.roads_box_km2("[out:json];way;out geom;")


class TheClimbStopsAtATown(unittest.TestCase):
    """The two limits the re-run of the thirty found (30 Nov 2026): the climb stops at
    the first ONS built-up area (Shiphay -> Torquay, not on to the borough of Torbay),
    and in a metropolitan county a town filed under the borough's main town keeps its
    own name (Sutton Coldfield is not Birmingham)."""

    def setUp(self):
        self.namer = _namer(self, [
            _stop("SHIP001", "Shiphay", parent="Torquay", AdministrativeAreaCode="060"),
            _stop("TORQ001", "Torquay", parent="Torbay", AdministrativeAreaCode="060"),
            _stop("SUTT001", "Sutton Coldfield", parent="Birmingham", AdministrativeAreaCode="105"),
            _stop("WILL001", "Willenhall", parent="Walsall", AdministrativeAreaCode="110"),
            _stop("SMEA001", "Southmead", parent="Bristol", AdministrativeAreaCode="009"),
            _stop("SOWE001", "Sowerby", parent="Halifax", AdministrativeAreaCode="107"),
        ], ipn=[("LOC", "Shiphay", 50.477, -3.560), ("BUA", "Torquay", 50.465, -3.530),
                ("LOC", "Sowerby Bridge", 53.708, -1.909, "West Yorkshire"),
                ("BUA", "Halifax", 53.721, -1.862, "West Yorkshire"),
                ("LOC", "Sutton Coldfield", 52.568, -1.834, "West Midlands"),
                ("BUA", "Birmingham", 52.480, -1.900, "West Midlands"),
                ("BUA", "Willenhall", 52.595, -2.041, "West Midlands"),
                ("LOC", "Southmead", 51.504, -2.602), ("BUA", "Bristol", 51.455, -2.590)])

    def test_the_climb_stops_at_the_first_built_up_area(self):
        self.assertEqual(self.namer.terminus("SHIP001", 50.477, -3.560), ("Torquay", True))

    def test_a_built_up_area_is_not_lifted(self):
        self.assertEqual(self.namer.terminus("TORQ001", 50.465, -3.530), ("Torquay", True))
        self.assertEqual(self.namer.terminus("WILL001", 52.595, -2.041), ("Willenhall", True))

    def test_a_town_in_a_metropolitan_county_keeps_its_name(self):
        self.assertEqual(self.namer.terminus("SUTT001", 52.568, -1.834),
                         ("Sutton Coldfield", True))

    def test_the_county_is_where_the_stop_is_not_what_it_is_called(self):
        # No ONS record of this Sowerby, so only its position says West Yorkshire.
        self.assertEqual(self.namer.terminus("SOWE001", 53.705, -1.915), ("Sowerby", True))

    def test_a_suburb_elsewhere_is_still_its_city(self):
        self.assertEqual(self.namer.terminus("SMEA001", 51.504, -2.602), ("Bristol", True))

    def test_the_towns_own_umbrella_parent_is_not_a_destination(self):
        # Great Malvern, the fifth sample: every Malvern suburb is filed under "The
        # Malverns", which is no built-up area, so both ends were lifted to one name.
        n = _namer(self, [
            _stop("GMAL001", "Great Malvern", parent="The Malverns", AdministrativeAreaCode="200"),
            _stop("LINK001", "Malvern Link", parent="The Malverns", AdministrativeAreaCode="200"),
            _stop("WELL001", "Malvern Wells", parent="The Malverns", AdministrativeAreaCode="200"),
            _stop("OXMO001", "Oxmoor", parent="Huntingdon", AdministrativeAreaCode="020"),
            _stop("HART001", "Hartford", parent="Huntingdon", AdministrativeAreaCode="020"),
        ], ipn=[("LOC", "Malvern Link", 52.13, -2.32), ("LOC", "Malvern Wells", 52.07, -2.32),
                ("BUA", "Malvern", 52.11, -2.33), ("LOC", "Oxmoor", 52.34, -0.19),
                ("BUA", "Huntingdon", 52.33, -0.18)])
        self.assertEqual(n.terminus("LINK001", 52.13, -2.32, town="Great Malvern"), ("Malvern Link", True))
        self.assertEqual(n.terminus("WELL001", 52.07, -2.32, town="Great Malvern"), ("Malvern Wells", True))
        # From elsewhere the climb is unchanged, and a parent that is a town still lifts.
        self.assertEqual(n.terminus("LINK001", 52.13, -2.32, town="Worcester"), ("The Malverns", True))
        self.assertEqual(n.terminus("OXMO001", 52.34, -0.19, town="Hartford"), ("Huntingdon", True))

    def test_a_namesake_far_away_says_nothing(self):
        far = _namer(self, [_stop("SMEA001", "Southmead", parent="Bristol")],
                     ipn=[("BUA", "Southmead", 54.0, -1.0)])
        self.assertEqual(far.terminus("SMEA001", 51.504, -2.602), ("Bristol", True))


class TheEndOfASpokeIsAChoice(unittest.TestCase):
    """`_end_candidates` names what the label was chosen BETWEEN (OA-436, for A13).

    The audit asked the drafter to name "the end most journeys reach, or the larger
    locality". Measured on the six spokes it was filed for, both rules write the
    label the drafter already produces and the live sheet carries the other one --
    Cambridge where St Ives' B says Hinchingbrooke, Cambridge where St Neots' 905
    says Bedford. And on St Ives' 9 and 69 every stop pattern is a single trip, so
    there is nothing for "most journeys" to count. Which end of a through route to
    draw is a decision about the whole sheet, so the drafter surfaces it instead.
    """

    class Namer:
        def name(self, atco, lat, lon):
            return {"a": "Town", "b": "Hinchingbrooke", "c": "Cambridge",
                    "d": "Hamlet"}.get(atco, atco), True

        def terminus(self, atco, lat, lon, town=None):
            return self.name(atco, lat, lon)

    LL = {"a": (52.30, 0.00), "b": (52.38, 0.00), "c": (52.52, 0.00), "d": (52.42, 0.00)}
    ANCHOR = (52.30, 0.00)

    def candidates(self, chain, chosen):
        return dt._end_candidates(chain, self.LL, self.ANCHOR, self.Namer(), chosen)

    def test_a_through_route_offers_both_its_ends(self):
        out = self.candidates({"canonical": [{"stops": ["c", "a", "b"]},
                                             {"stops": ["b", "a", "c"]}]}, "Cambridge")
        self.assertIn("Hinchingbrooke", [c["place"] for c in out])

    def test_the_end_already_chosen_is_not_offered_again(self):
        out = self.candidates({"canonical": [{"stops": ["a", "c"]}]}, "Cambridge")
        self.assertEqual([c["place"] for c in out], [])

    def test_a_circular_offers_the_farthest_place_it_reaches(self):
        """St Ives' 9 is a 35-stop loop back to the bus station, so its LAST stop is
        the anchor and the drafter silently took the other direction instead."""
        out = self.candidates({"canonical": [{"stops": ["a", "d", "a"]}]}, "Hemingford")
        self.assertEqual([c["place"] for c in out], ["Hamlet"])

    def test_a_candidate_carries_its_distance_and_how_long_its_pattern_is(self):
        out = self.candidates({"canonical": [{"stops": ["a", "d", "c"]}]}, "Town")
        self.assertTrue(out)
        self.assertGreater(out[0]["km"], 1.0)
        self.assertEqual(out[0]["onPattern"], 3)

    def test_a_place_in_the_town_is_never_a_candidate(self):
        out = self.candidates({"canonical": [{"stops": ["a", "a"]}]}, "Somewhere")
        self.assertEqual(out, [])

    def test_a_route_with_no_spoke_yet_still_offers_its_ends(self):
        """Called with chosen=None for a route spoke_for_route() gave nothing.
        Huntingdon's AW1 is a circular back to the bus station, so it read as
        never leaving town -- and the live sheet draws it to The Alconburys."""
        out = self.candidates({"canonical": [{"stops": ["a", "c", "a"]}]}, None)
        self.assertEqual([c["place"] for c in out], ["Cambridge"])

    def test_a_route_that_really_stays_in_town_offers_nothing(self):
        self.assertEqual(self.candidates({"canonical": [{"stops": ["a", "a"]}]}, None), [])


class SpokesThatWouldOverprint(unittest.TestCase):
    """`decollide_bearings` spreads, and never merges.

    Ramsey's 303 and 305 both reach Huntingdon on bearing 201, and the radial
    generator drops or overlaps the colliding lozenge -- which made them one
    unreadable stack. They are genuinely distinct services, so merging them
    would be an unfounded claim about the real world; spreading them is not.
    """

    def test_two_spokes_on_one_bearing_are_pushed_apart(self):
        out = dt.decollide_bearings([{"bearing": 201}, {"bearing": 201}], min_gap=20)
        bearings = sorted(s["bearing"] for s in out)
        self.assertGreaterEqual(bearings[1] - bearings[0], 20)

    def test_both_spokes_survive_rather_than_one(self):
        out = dt.decollide_bearings([{"bearing": 201, "label": "a"},
                                     {"bearing": 201, "label": "b"}], min_gap=20)
        self.assertEqual(sorted(s["label"] for s in out), ["a", "b"])

    def test_spokes_already_clear_of_each_other_are_left_alone(self):
        out = dt.decollide_bearings([{"bearing": 10}, {"bearing": 90},
                                     {"bearing": 200}], min_gap=20)
        self.assertEqual(sorted(s["bearing"] for s in out), [10, 90, 200])

    def test_three_on_one_bearing_all_end_up_clear(self):
        out = dt.decollide_bearings([{"bearing": 180}, {"bearing": 180},
                                     {"bearing": 180}], min_gap=20)
        bearings = sorted(s["bearing"] for s in out)
        self.assertGreaterEqual(bearings[1] - bearings[0], 20)
        self.assertGreaterEqual(bearings[2] - bearings[1], 20)

    def test_two_spokes_either_side_of_north_are_pushed_apart(self):
        # buses-data plan T4: Nailsworth's one Stroud box at 0 and its Gloucester spoke at
        # 355 were left 5 degrees apart, both boxes touching, because only the gaps
        # between neighbours in sorted order were measured and 355 -> 0 is not one.
        out = dt.decollide_bearings([{"bearing": 0, "label": "Stroud"}, {"bearing": 83},
                                     {"bearing": 235}, {"bearing": 284},
                                     {"bearing": 355, "label": "Gloucester"}], min_gap=20)
        at = {s.get("label"): s["bearing"] for s in out}
        gap = abs(at["Stroud"] - at["Gloucester"]) % 360
        self.assertGreaterEqual(min(gap, 360 - gap), 20)

    def test_two_spokes_alone_either_side_of_north_are_pushed_apart(self):
        out = dt.decollide_bearings([{"bearing": 355}, {"bearing": 0}], min_gap=20)
        gap = abs(out[0]["bearing"] - out[1]["bearing"]) % 360
        self.assertGreaterEqual(min(gap, 360 - gap), 20)

    def test_one_spoke_is_left_where_it_is(self):
        self.assertEqual(dt.decollide_bearings([{"bearing": 123}]), [{"bearing": 123}])

    def test_every_bearing_comes_back_a_whole_number_on_the_compass(self):
        out = dt.decollide_bearings([{"bearing": 5}, {"bearing": 5}], min_gap=20)
        for s in out:
            self.assertIsInstance(s["bearing"], int)
            self.assertTrue(0 <= s["bearing"] < 360, s["bearing"])


class TheGeometryUnderAllOfIt(unittest.TestCase):
    """Both functions are checked against analytic values, not against
    themselves: 6371 km * pi/180 is 111.1949 km per degree of latitude, and a
    degree of longitude is that times cos(latitude). A test anchored on a number
    this module produced would agree with whatever it now does."""

    def test_a_degree_of_latitude(self):
        self.assertAlmostEqual(dt.km_between(52.0, 0.0, 53.0, 0.0), 111.1949, places=3)

    def test_a_degree_of_longitude_shrinks_with_the_cosine(self):
        # The term a haversine written without cos(lat) drops; at 52N that is a
        # 62% overstatement of every east-west distance on the draft.
        self.assertAlmostEqual(dt.km_between(52.0, 0.0, 52.0, 1.0),
                               111.1949 * math.cos(math.radians(52.0)), places=2)

    def test_a_stop_is_no_distance_from_itself(self):
        self.assertAlmostEqual(dt.km_between(52.45, -0.11, 52.45, -0.11), 0.0, places=9)

    def test_the_compass(self):
        self.assertAlmostEqual(dt._bearing(52.0, 0.0, 53.0, 0.0), 0.0, places=6)
        self.assertAlmostEqual(dt._bearing(53.0, 0.0, 52.0, 0.0), 180.0, places=6)
        self.assertAlmostEqual(dt._bearing(52.0, 0.0, 52.0, 1.0), 90.0, delta=1.0)
        self.assertAlmostEqual(dt._bearing(52.0, 0.0, 52.0, -1.0), 270.0, delta=1.0)


# --------------------------------------------------------------------------
# What the draft says about its own evidence
# --------------------------------------------------------------------------
class EveryDraftedServiceSaysItIsUnverified(unittest.TestCase):
    """`build_verified_services` writes the S1 file a Tier-2 draft ships with.

    The whole safety of an unattended draft rests on this flag: S1 here skips
    the bustimes cross-check and the operator-PDF disagreement audit entirely,
    so community and DRT services BODS omits are simply absent. A service that
    came through this path and read `verified: true` would be a claim nobody
    made, on the file every later stage and every reviewer trusts.
    """

    def setUp(self):
        self.dir = _stubs.scratch("draft-town-s1-")
        self.out = os.path.join(self.dir, "verified-services.json")

    def _build(self, facts):
        src = _stubs.write_json(os.path.join(self.dir, "gtfs-services.json"), facts)
        routes = dt.build_verified_services(src, self.out)
        with io.open(self.out, encoding="utf-8") as fh:
            return routes, json.load(fh)

    def test_nothing_that_came_through_here_is_marked_verified(self):
        routes, out = self._build({"services": [
            {"route": "46", "operator": "Whippet"},
            {"route": "X31", "operator": "Stagecoach East"}]})
        self.assertEqual(routes, ["46", "X31"])
        self.assertEqual([s["verified"] for s in out["services"]], [False, False])

    def test_the_source_names_what_was_not_checked(self):
        _routes, out = self._build({"services": [{"route": "46"}]})
        src = out["services"][0]["verifySource"]
        for phrase in ("GTFS only", "NOT cross-checked", "bustimes.org",
                       "community/DRT", "NOT included"):
            self.assertIn(phrase, src)

    def test_every_field_the_pull_carried_survives(self):
        _routes, out = self._build({"services": [
            {"route": "46", "operator": "Whippet", "days": "Mon-Sat",
             "termini": ["St Ives", "Huntingdon"]}]})
        s = out["services"][0]
        self.assertEqual(s["operator"], "Whippet")
        self.assertEqual(s["days"], "Mon-Sat")
        self.assertEqual(s["termini"], ["St Ives", "Huntingdon"])

    def test_a_bare_list_is_read_as_the_services(self):
        routes, out = self._build([{"route": "9"}])
        self.assertEqual(routes, ["9"])
        self.assertEqual(out["services"][0]["verified"], False)

    def test_the_file_it_read_is_not_the_file_it_wrote(self):
        src = _stubs.write_json(os.path.join(self.dir, "gtfs-services.json"),
                                {"services": [{"route": "46"}]})
        dt.build_verified_services(src, self.out)
        with io.open(src, encoding="utf-8") as fh:
            self.assertNotIn("verified", json.load(fh)["services"][0])


class AnUnansweredPullIsNotAnEmptyOne(unittest.TestCase):
    """OA-339: `overpass()` used to write {"elements": []} when two tries failed.

    The helper it now calls is replaced for the duration, so these ask what
    draft_town DOES with an answer or a refusal, and reach no server.
    """

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.dest = os.path.join(self.tmp, "osm.json")
        self.saved = dt.overpass_fetch.fetch
        self.addCleanup(setattr, dt.overpass_fetch, "fetch", self.saved)

    def test_a_refusal_stops_the_stage_and_writes_nothing(self):
        def refuse(*_a, **_k):
            raise dt.overpass_fetch.OverpassUnreachable("osm.json: no Overpass host answered")
        dt.overpass_fetch.fetch = refuse
        with self.assertRaises(SystemExit) as cm:
            dt.overpass("q", self.dest)
        self.assertFalse(os.path.exists(self.dest), "a refusal was written to disk as an answer")
        self.assertIn("NOT written", str(cm.exception.code))

    def test_an_answer_is_written_as_it_came(self):
        answer = {"version": 0.6, "elements": [{"type": "node", "id": 7}]}
        dt.overpass_fetch.fetch = lambda *_a, **_k: answer
        self.assertEqual(dt.overpass("q", self.dest), answer)
        with open(self.dest, encoding="utf-8") as fh:
            self.assertEqual(json.load(fh), answer)


class ANewMapIsDrawnNorthUp(unittest.TestCase):
    """buses-data OA-454: the drafter pins north, and never over a person's angle."""

    def test_a_draft_with_no_design_block_is_pinned_north(self):
        self.assertEqual(dt.pin_north({})["design"], {"fixedOrientation": "north"})

    def test_the_rest_of_an_existing_design_block_is_kept(self):
        draft = dt.pin_north({"design": {"footerSafe": True}})
        self.assertEqual(draft["design"], {"footerSafe": True, "fixedOrientation": "north"})

    def test_an_angle_somebody_chose_is_left_alone(self):
        for chosen in (-35, "auto", 0):
            with self.subTest(chosen=chosen):
                draft = dt.pin_north({"design": {"fixedOrientation": chosen}})
                self.assertEqual(draft["design"]["fixedOrientation"], chosen)


class TheFrameIsTheTownByDistance(unittest.TestCase):
    """buses-data plan T3: the drafter says how much of a place the sheet shows.

    The anchor's ATCO prefix decided it, and drew Cheddleton as a junction at 50 m,
    Babraham as a 100 m strip and Matlock without its bus station."""

    def test_the_reach_is_three_quarters_of_the_radius_by_default(self):
        # the same reach #414 uses to decide that a route is the town's at all
        self.assertEqual(dt.town_reach_km(1.6), 1.2)

    def test_serve_km_overrides_the_reach(self):
        self.assertEqual(dt.town_reach_km(1.6, 0.9), 0.9)

    def test_the_drafted_block_fits_the_frame_round_the_anchor(self):
        ir = dt.internal_roads_block({}, (), 1.2)
        self.assertEqual(ir["fitAround"], {"radiusKm": 1.2, "minHalfKm": dt.FRAME_MIN_HALF_KM})

    def test_the_square_is_at_least_half_a_kilometre(self):
        # less, and a village is a junction again; the anchor's label needs the ground
        self.assertGreaterEqual(dt.FRAME_MIN_HALF_KM, 0.5)

    def test_CONTROL_no_reach_no_fitAround(self):
        self.assertNotIn("fitAround", dt.internal_roads_block({}))

    def test_the_key_lists_only_what_the_sheet_draws(self):
        self.assertIs(dt.frame_the_town({})["design"]["keyDrawnOnly"], True)
        self.assertIs(dt.frame_the_town({})["design"]["landmarkRule"], True)
        self.assertIs(dt.frame_the_town({"design": {"landmarkRule": False}})["design"]["landmarkRule"], False)
        # engine 1.2: Soham's "to Cambridge" ran past the frame once the QR footer came in
        self.assertIs(dt.frame_the_town({})["design"]["exitInFrame"], True)
        self.assertIs(dt.frame_the_town({"design": {"exitInFrame": False}})["design"]["exitInFrame"], False)
        # and a road name: New Alresford's "Bighton Road" crossed the top edge
        self.assertIs(dt.frame_the_town({})["design"]["roadNamesInFrame"], True)

    def test_a_drafted_exit_has_at_most_three_destination_rows(self):
        # East Farleigh (the fifth sample) stacked five down its west edge.
        self.assertEqual(dt.frame_the_town({})["design"]["exitRowsMax"], 3)
        self.assertEqual(dt.frame_the_town({"design": {"exitRowsMax": 5}})["design"]["exitRowsMax"], 5)

    def test_a_drafted_out_and_back_is_drawn_once(self):
        # Swanley (the fifth sample): hairpins to Asda and the station tied a knot.
        d = dt.frame_the_town({})["design"]
        self.assertIs(d["laneRibbon"], True)
        self.assertIs(d["laneTrim"], True)
        self.assertIs(dt.frame_the_town({"design": {"laneRibbon": False}})["design"]["laneRibbon"], False)

    # ---- the third sample's round (buses-data plan, 30 November 2026) --------------
    def test_exits_get_room_between_the_town_and_the_frame(self):
        # 4 mm left every exit's badge and caption on the town's own lines
        self.assertEqual(dt.internal_roads_block({}, (), 1.2)["fitMargin"], dt.EXIT_ROOM_MM)
        self.assertGreaterEqual(dt.EXIT_ROOM_MM, 12)

    @staticmethod
    def _feat(key, typ, label):
        return {"key": key, "type": typ, "label": label, "labelPos": "auto"}

    def test_two_railways_draw_every_line_once_and_each_name_on_its_own(self):
        # Frodsham: "Railway" and "Halton Curve" both keyed railway printed at one spot
        out = dt.distinct_feature_keys([self._feat("a56", "road", "A56"),
                                        self._feat("railway", "railway", "Railway"),
                                        self._feat("railway", "railway", "Halton Curve")])
        self.assertEqual([(f["key"], f["label"], bool(f.get("nameOnly"))) for f in out],
                         [("a56", "A56", False), ("railway", "", False), ("railway_2", "Halton Curve", True)])

    def test_two_named_railways_each_keep_their_name(self):
        out = dt.distinct_feature_keys([self._feat("railway", "railway", "Brighton Main Line (Quarry Line)"),
                                        self._feat("railway", "railway", "Brighton Main Line (Redhill Line)")])
        self.assertEqual([f["key"] for f in out], ["railway", "railway_2", "railway_3"])
        self.assertEqual(len({f["key"] for f in out}), len(out))

    def test_a_named_railway_query_reads_that_name_only(self):
        box = {"s": 1, "w": 2, "n": 3, "e": 4}
        q = dt.feature_query(box, {"type": "railway", "label": "Halton Curve", "nameOnly": True})
        self.assertIn('["name"="Halton Curve"]', q)
        self.assertNotIn('["name"', dt.feature_query(box, {"type": "railway", "label": ""}))

    def test_two_rivers_are_rekeyed_not_overwritten(self):
        out = dt.distinct_feature_keys([self._feat("river", "river", "River Ouse"), self._feat("river", "river", "River Foss")])
        self.assertEqual([f["key"] for f in out], ["river", "river_2"])

    def test_CONTROL_one_feature_of_each_key_is_untouched(self):
        feats = [self._feat("a56", "road", "A56"), self._feat("railway", "railway", "Railway")]
        self.assertEqual(dt.distinct_feature_keys(feats), feats)

    def test_a_key_choice_somebody_made_is_left_alone(self):
        self.assertIs(dt.frame_the_town({"design": {"keyDrawnOnly": False}})["design"]["keyDrawnOnly"], False)


# --------------------------------------------------------------------------
# Which railway ways a feature pull asks for (buses-data OA-520)
# --------------------------------------------------------------------------
class RailwayIsRunningLinesOnly(unittest.TestCase):
    """A siding drew as a loose stub south of Ely station on Ely Co-op v1.29.

    OSM tags a siding, yard, spur or crossover `service=*` on a `railway=rail`
    way; a running line carries no `service` key. The pull asks for the second
    only, and a map that steers by one of the first names it by way id.
    """
    BOX = {"s": 52.38, "w": 0.24, "n": 52.40, "e": 0.28}

    def railway(self, **extra):
        return dt.feature_query(self.BOX, dict({"key": "railway", "type": "railway", "label": ""}, **extra))

    def test_a_way_tagged_service_is_not_asked_for(self):
        self.assertIn('way["railway"="rail"][!"service"](52.38,0.24,52.4,0.28)', self.railway())

    def test_nothing_else_is_asked_for_by_default(self):
        self.assertNotIn("way(id:", self.railway())

    def test_a_named_siding_is_asked_for_by_id_as_well(self):
        q = self.railway(keepWays=[123456, "789"])
        self.assertIn('[!"service"]', q)
        self.assertIn("way(id:123456,789)", q)

    def test_the_query_is_still_one_union_with_geometry(self):
        q = self.railway(keepWays=[1])
        self.assertTrue(q.startswith("[out:json][timeout:60];("))
        self.assertTrue(q.endswith(";);out geom;"))

    def test_a_river_is_asked_for_by_name_unchanged(self):
        q = dt.feature_query(self.BOX, {"key": "river", "type": "river", "label": "River Great Ouse"})
        self.assertIn('way["waterway"="river"]["name"="River Great Ouse"]', q)
        self.assertNotIn("service", q)


# --------------------------------------------------------------------------
# The Phase 1 trial's silent faults (buses-data, 2026-11-28). Each class is one
# row of that note's "Why so few got through" table, written as a property.
# --------------------------------------------------------------------------
class ADistrictIsNotADestination(unittest.TestCase):
    """NaPTAN's "Leek Town Centre" is Leek. (The district half of this class, Haverhill
    answering {suburb: Haverhill, city: West Suffolk}, was a Nominatim answer; the ONS
    fallback reads no district at all, which TheFallbackIsTheNearestOnsPlace pins.)"""

    def setUp(self):
        self.namer = _namer(self, [
            _stop("3800C001", "Leek Town Centre", parent="Leek"),
            _stop("3800C002", "Sheffield Centre", parent="Sheffield"),
            _stop("3800C003", "Shopping Centre", parent="Leek"),
            _stop("3800C004", "Bus Centre"),
        ])

    def test_a_town_centre_locality_is_its_town(self):
        self.assertEqual(self.namer.name("3800C001", 0, 0), ("Leek", True))
        self.assertEqual(self.namer.name("3800C002", 0, 0), ("Sheffield", True))

    def test_a_plain_centre_is_folded_only_into_its_own_parent(self):
        self.assertEqual(self.namer.name("3800C003", 0, 0), ("Shopping Centre", True))
        self.assertEqual(self.namer.name("3800C004", 0, 0), ("Bus Centre", True))


class EveryRoadOutGetsItsOwnSpoke(unittest.TestCase):
    """A through route is two spokes, and a chain is split where it passes the town
    even when no stop on it is in the town's locality (East Rainton's 454)."""

    def setUp(self):
        self.namer = _namer(self, [
            _stop("T001", "Town"), _stop("W001", "Westby"), _stop("W002", "Farwest"),
            _stop("E001", "Eastby"), _stop("E002", "Fareast"),
            _stop("N001", "Nearby"),
        ])
        self.ll = {"T001": _at(0), "W001": _at(-1), "W002": _at(-2),
                   "E001": _at(1), "E002": _at(2.5),
                   "N001": (ANCHOR[0] + 0.012, ANCHOR[1])}      # ~1.3 km north

    def _spoke(self, *dirs):
        return dt.spoke_for_route(_chain(*dirs), self.ll, ("T00",), ANCHOR,
                                  self.namer, town="Town")

    def _labels(self, sp):
        return [sp["label"]] + [a["label"] for a in sp["arms"]]

    def test_a_through_route_in_both_directions_is_two_spokes(self):
        sp = self._spoke(["W002", "W001", "T001", "E001", "E002"],
                         ["E002", "E001", "T001", "W001", "W002"])
        self.assertEqual(sorted(self._labels(sp)), ["Fareast", "Farwest"])
        west = next(a for a in [sp, *sp["arms"]] if a["label"] == "Farwest")
        self.assertEqual(west["stops"], ["Westby", "Farwest"])
        self.assertTrue(240 <= west["bearing"] <= 300, west["bearing"])

    def test_one_direction_in_the_feed_still_draws_both_ends(self):
        sp = self._spoke(["W002", "W001", "T001", "E001", "E002"])
        self.assertEqual(sorted(self._labels(sp)), ["Fareast", "Farwest"])

    def test_a_chain_that_never_enters_the_locality_is_split_where_it_passes(self):
        # The old rule read the whole chain as outward and drew Farwest "on the way
        # to" Fareast. N001 is the stop nearest the anchor, so the split is there.
        sp = self._spoke(["W002", "W001", "N001", "E001", "E002"])
        for arm in [sp, *sp["arms"]]:
            self.assertFalse({"Westby", "Farwest"} & set(arm["stops"])
                             and {"Eastby", "Fareast"} & set(arm["stops"]), arm["stops"])
        self.assertEqual(sorted(self._labels(sp)), ["Fareast", "Farwest"])

    def test_a_route_that_starts_in_town_is_one_spoke(self):
        sp = self._spoke(["T001", "E001", "E002"], ["E002", "E001", "T001"])
        self.assertEqual(self._labels(sp), ["Fareast"])

    def test_a_short_working_on_the_same_road_is_not_a_second_spoke(self):
        sp = self._spoke(["T001", "E001", "E002"], ["T001", "E001"])
        self.assertEqual(self._labels(sp), ["Fareast"])

    def test_a_pattern_that_never_comes_near_the_town_draws_nothing(self):
        # Chard's block also holds Frome, 60 km off, and Frome's own route 30 chained
        # as Chard's: "30 to Frome ~7 min". Its nearest stop is far beyond PASS_KM.
        self.ll.update({"F001": _at(10), "F002": _at(11)})
        self.namer = _namer(self, [_stop("T001", "Town"), _stop("E001", "Eastby"),
                                   _stop("E002", "Fareast"), _stop("F001", "Frome"),
                                   _stop("F002", "Lower Keyford")])
        sp = self._spoke(["T001", "E001", "E002"], ["F001", "F002"])
        self.assertEqual(self._labels(sp), ["Fareast"])
        self.assertIsNone(self._spoke(["F001", "F002"]))

    def test_a_second_end_on_the_same_bearing_is_the_same_road(self):
        # Wendens Ambo's 319: Haverhill one way, Withersfield beside it the other.
        self.ll["E009"] = (ANCHOR[0] + 0.004, ANCHOR[1] + 0.06)        # ~10 deg off east
        self.namer = _namer(self, [_stop("T001", "Town"), _stop("E001", "Eastby"),
                                   _stop("E002", "Fareast"), _stop("E009", "Besideast")])
        sp = self._spoke(["T001", "E001", "E002"], ["E009", "T001"])
        self.assertEqual(self._labels(sp), ["Fareast"])

    def test_each_spoke_names_the_two_stops_its_time_is_measured_between(self):
        sp = self._spoke(["W002", "W001", "T001", "E001", "E002"])
        for arm in [sp, *sp["arms"]]:
            self.assertEqual(arm["fromStop"], "T001")
        self.assertEqual({a["toStop"] for a in [sp, *sp["arms"]]}, {"W002", "E002"})


class AnUnnamedTerminusIsNotPrintedAsOne(unittest.TestCase):
    """The terminus used to be re-appended without its doubt flag."""

    def test_the_last_confident_place_is_the_label(self):
        namer = _namer(self, [_stop("T001", "Town"), _stop("E001", "Eastby")])
        namer._lookup = lambda lat, lon: ("West Suffolk", False)
        ll = {"T001": _at(0), "E001": _at(1), "X9999999901": _at(2)}
        sp = dt.spoke_for_route(_chain(["T001", "E001", "X9999999901"]), ll, ("T00",),
                                ANCHOR, namer, town="Town")
        self.assertEqual(sp["label"], "Eastby")
        self.assertNotIn("West Suffolk", " ".join(sp["stops"]))


class AStopTheRegisterDoesNotKnowNamesNoPlaceOnTheWay(unittest.TestCase):
    """St Neots' 18A, 30 December 2026: its new timetable calls at two stops NaPTAN lacked
    (Cambridge Road, Wintringham and Cambourne Village College). The nearest ONS places,
    "Green End" and "Lower Cambourne", went on the spoke and into "via", and
    via_on_chain.js refused the town: no stop of the route is in either."""

    def setUp(self):
        self.namer = _namer(self, [
            _stop("T001", "St Neots"), _stop("E001", "Loves Farm"), _stop("E002", "Cambourne"),
        ], ipn=[("LOC", "Green End", *_at(1.5)), ("LOC", "Lower Cambourne", *_at(2)),
                ("LOC", "Upper Cambourne", *_at(4))])
        self.ll = {"T001": _at(0), "E001": _at(1), "5921X1": _at(1.5), "5921X2": _at(2),
                   "E002": _at(3), "5921X9": _at(4)}

    def _spoke(self, *stops):
        return dt.spoke_for_route(_chain(stops), self.ll, ("T00",), ANCHOR, self.namer,
                                  town="St Neots")

    def test_a_stop_on_the_way_adds_no_place(self):
        sp = self._spoke("T001", "E001", "5921X1", "5921X2", "E002")
        self.assertEqual(sp["stops"], ["Loves Farm", "Cambourne"])
        self.assertEqual(sp["called"], ["Loves Farm", "Cambourne"])

    def test_the_end_stop_is_still_named_by_the_nearest_place(self):
        sp = self._spoke("T001", "E001", "5921X1", "5921X9")
        self.assertEqual(sp["stops"], ["Loves Farm", "Upper Cambourne"])
        self.assertEqual(sp["toStop"], "5921X9")

    def test_with_no_register_at_all_the_ons_places_are_all_there_is(self):
        self.namer.naptan = {}
        sp = self._spoke("T001", "5921X1", "E002")
        self.assertIn("Green End", sp["stops"])


class ThePanelTitleIsAPlace(unittest.TestCase):
    """Never a headsign, never the town twice, never bootstrap's placeholder."""

    EXT = [{"route": "56", "label": "Manea"}, {"route": "56", "label": "Wisbech"},
           {"route": "46", "label": "Wisbech"}]

    def test_one_end_two_ends_and_none(self):
        self.assertEqual(dt.describe_route("46", "March", self.EXT, {}), "March – Wisbech")
        self.assertEqual(dt.describe_route("56", "March", self.EXT, {}), "March – Manea / Wisbech")
        self.assertEqual(dt.describe_route("33A", "March", self.EXT, {}), "March Town Service")

    def test_a_merged_member_takes_its_leads_ends(self):
        self.assertEqual(dt.describe_route("46A", "March", self.EXT, {}, {"46A": "46"}),
                         "March – Wisbech")

    def test_with_no_spoke_the_internal_termini_name_it_but_never_the_town(self):
        t = {"157": {"start": "Matlock"}, "141": {"start": "Alfreton", "end": "Matlock"}}
        self.assertEqual(dt.describe_route("157", "Matlock", [], t), "Matlock Town Service")
        self.assertEqual(dt.describe_route("141", "Matlock", [], t), "Matlock – Alfreton")

    def test_a_flagged_name_is_not_a_title(self):
        ext = [{"route": "9", "label": "Somewhere <check>"}]
        self.assertEqual(dt.describe_route("9", "March", ext, {}), "March Town Service")


class TheTimeIsTheJourneyDrawn(unittest.TestCase):
    """arm_minutes times between the spoke's own two stops, and refuses the
    impossible. Chard's 99 to Taunton was "~12 min" from another journey."""

    def setUp(self):
        self.namer = _namer(self, [_stop("T001", "Town"), _stop("E001", "Eastby"),
                                   _stop("E002", "Fareast"), _stop("E003", "Fareast")])
        self.ll = {"T001": _at(0), "E001": _at(1), "E002": _at(5), "E003": _at(5.01)}
        trips, times = [], []
        for n in range(4):
            trips.append({"route_id": "R", "service_id": "S", "trip_id": f"out{n}"})
            for seq, (sid, t) in enumerate([("T001", "08:00:00"), ("E001", "08:10:00"),
                                            ("E002" if n else "E003", "08:30:00")]):
                times.append({"trip_id": f"out{n}", "stop_id": sid, "stop_sequence": str(seq),
                              "arrival_time": t, "departure_time": t})
            # the other direction, which must not lend its time to this spoke
            trips.append({"route_id": "R", "service_id": "S", "trip_id": f"back{n}"})
            for seq, (sid, t) in enumerate([("E002", "09:00:00"), ("T001", "09:02:00")]):
                times.append({"trip_id": f"back{n}", "stop_id": sid, "stop_sequence": str(seq),
                              "arrival_time": t, "departure_time": t})
        path = os.path.join(_stubs.scratch("draft-town-gtfs-"), "g.sqlite")
        _stubs.gtfs_db(path, {"routes": [{"route_id": "R", "route_short_name": "99"}],
                              "trips": trips, "stop_times": times})
        import sqlite3
        self.con = sqlite3.connect(path)

    def tearDown(self):
        self.con.close()

    def test_the_drawn_journey_is_timed_and_a_trip_to_the_same_locality_counts(self):
        mins, why = dt.arm_minutes(self.con.cursor(), "99", "T001", "E002", self.ll, self.namer)
        self.assertEqual((mins, why), (30, None))

    def test_the_reverse_journey_is_not_this_spokes_time(self):
        # The only trips from E002 to T001 take 2 minutes for 10 km, so it is refused.
        mins, why = dt.arm_minutes(self.con.cursor(), "99", "E002", "T001", self.ll, self.namer)
        self.assertIsNone(mins)
        self.assertIn("km/h", why)

    def test_no_trip_is_no_time(self):
        mins, why = dt.arm_minutes(self.con.cursor(), "99", "E001", "T001", self.ll, self.namer)
        self.assertIsNone(mins)
        self.assertIn("no trip", why)

    def test_one_trip_is_a_time(self):
        """84 of 238 boxes had none (17 Dec 2026), nearly all for a bus that runs once or twice."""
        cur = self.con.cursor()
        cur.execute("DELETE FROM trips WHERE trip_id IN ('out1', 'out2', 'out3')")
        cur.execute("DELETE FROM stop_times WHERE trip_id IN ('out1', 'out2', 'out3')")
        self.assertEqual(dt.arm_minutes(cur, "99", "T001", "E001", self.ll, self.namer), (10, None))


class TheDraftRetractsALabelItCannotPlace(unittest.TestCase):
    """13 of the trial's 15 S4 refusals were the drafter's own feature labels."""

    WARN = (
        "3 warnings, 2 blocking.\n\n--- BLOCKING (2) ---\n"
        '[internal] feature: label "A11" is set to labelPos:"auto", but no spot along its '
        "drawn ink is both clear of other ink and big enough for the name — it was not drawn.\n"
        "[s1] s1: route 13A is in S1's services but not drawn\n\n"
        "--- WARN (1) ---\n"
        '[internal] feature: label "A505" is set to labelPos:"auto", but no spot here\n')

    def test_only_blocking_label_refusals_are_read(self):
        path = os.path.join(_stubs.scratch("draft-town-warn-"), "build-warnings.txt")
        open(path, "w", encoding="utf-8").write(self.WARN)
        labels, other = dt.feature_label_refusals(path)
        self.assertEqual(labels, ["A11"])
        self.assertEqual(len(other), 1)
        self.assertIn("13A", other[0])

    def test_a_missing_file_is_no_refusal(self):
        self.assertEqual(dt.feature_label_refusals("Z:/no/such/file.txt"), ([], []))

    def test_the_line_stays_and_only_the_auto_label_goes(self):
        d = {"features": [{"key": "a11", "label": "A11", "labelPos": "auto"},
                          {"key": "r", "label": "River Cam", "labelPos": {"x": 1, "y": 2}},
                          {"key": "a505", "label": "A505", "labelPos": "auto"}]}
        out = dt.retract_feature_labels(d, ["A11", "River Cam"])
        self.assertEqual([f["labelPos"] for f in out["features"]], [None, {"x": 1, "y": 2}, "auto"])
        self.assertEqual(len(out["features"]), 3)


class ABundledVariantHasNoBadgeOfItsOwn(unittest.TestCase):
    """Phase 1 re-run: Yatton's X1a was in no panel but still a grey badge on the X1."""

    def draft(self):
        return {"palette": {"X1": "#c00", "X1a": "#0c0", "X10": "#00c", "32": "#111", "X32": "#222"},
                "textOn": {"X1": "#fff", "X1a": "#fff"},
                "internalDesc": {"X1": ["Yatton – Bristol", "Daily"], "X1a": ["Yatton – Bristol", "Daily"]},
                "routeOrder": ["X1a", "X1", "X10", "32", "X32"], "panelOrder": ["X1", "X1a", "X10"],
                "operators": [{"name": "First", "routes": ["X1", "X1a"]}, {"name": "Stage", "routes": ["X1a"]}],
                "orientationRoute": "X1a", "titleColor": "#0c0"}

    def externals(self):
        return [{"route": "X1", "label": "Bristol"}, {"route": "X1a", "label": "Bristol"},
                {"route": "X1", "label": "Weston-super-Mare"}, {"route": "X10", "label": "Wrington"},
                {"route": "32", "routes": ["32", "X32"], "label": "Peterborough"}]

    def test_every_badge_on_a_spoke_has_a_colour_and_a_panel_line(self):
        d = self.draft()
        kept, away = dt.merge_variant_families(d, self.externals(), {"X1": ["X1a"]})
        self.assertEqual(away, {"X1a"})
        badges = [r for e in kept for r in (e.get("routes") or [e["route"]])]
        self.assertNotIn("X1a", badges)
        self.assertTrue(all(r in d["palette"] for r in badges))
        self.assertEqual([e["label"] for e in kept if e["route"] == "X1"], ["Bristol", "Weston-super-Mare"])
        self.assertNotIn("routes", kept[0])

    def test_a_shared_spoke_of_separate_services_keeps_both(self):
        kept, _ = dt.merge_variant_families(self.draft(), self.externals(), {"X1": ["X1a"]})
        self.assertEqual([e.get("routes") for e in kept if e["route"] == "32"], [["32", "X32"]])

    def test_the_member_leaves_every_route_keyed_map(self):
        d = self.draft()
        dt.merge_variant_families(d, self.externals(), {"X1": ["X1a"]})
        self.assertNotIn("X1a", d["palette"]); self.assertNotIn("X1a", d["textOn"])
        self.assertNotIn("X1a", d["internalDesc"])
        self.assertEqual(d["routeOrder"], ["X1", "X10", "32", "X32"])
        self.assertEqual(d["panelOrder"], ["X1", "X10"])
        self.assertEqual(d["operators"], [{"name": "First", "routes": ["X1"]}])
        self.assertEqual((d["orientationRoute"], d["titleColor"]), ("X1", "#c00"))

    def test_no_family_changes_nothing(self):
        d, ex = self.draft(), self.externals()
        kept, away = dt.merge_variant_families(d, ex, {})
        self.assertEqual((kept, away, d), (ex, set(), self.draft()))


class OneBoxPerDestination(unittest.TestCase):
    """buses-data plan T3: Truro in five boxes at Perranarworthal, Saffron Walden in five at
    Wendens Ambo, Derby in four at Borrowash -- one spoke per route, where the place radial
    draws one per place you can reach, with a badge for every bus that goes there."""

    def ext(self, route, label, bearing, stops, frm=None, to=None, **kw):
        return {"route": route, "label": label, "days": "Mon-Sat", "bearing": bearing,
                "side": "up", "stops": list(stops) + [label],
                "_from": frm or f"{route}-from", "_to": to or f"{route}-to", **kw}

    def borrowash(self):
        return [self.ext("9", "Derby", 270, ["Spondon"]),
                self.ext("1", "Nottingham", 60, ["Draycott", "Toton", "Beeston"]),
                self.ext("20", "Derby", 300, ["Spondon", "Chaddesden"]),
                self.ext("i4", "Derby", 280, ["Spondon"]),
                self.ext("i4", "Nottingham", 75, ["Risley", "Stapleford", "Beeston"])]

    def test_one_box_for_every_destination_the_routes_share(self):
        out, apart = dt.one_box_per_destination(self.borrowash())
        self.assertEqual([e["label"] for e in out], ["Derby", "Nottingham"])
        self.assertEqual(apart, [])

    def test_every_bus_that_goes_there_is_a_badge_and_the_first_is_the_lead(self):
        derby, notts = dt.one_box_per_destination(self.borrowash())[0]
        self.assertEqual((derby["route"], derby["routes"]), ("9", ["9", "20", "i4"]))
        self.assertEqual((notts["route"], notts["routes"]), ("1", ["1", "i4"]))

    def test_a_tick_is_a_place_every_bus_on_the_spoke_calls_at(self):
        derby, notts = dt.one_box_per_destination(self.borrowash())[0]
        self.assertEqual(derby["stops"], ["Spondon", "Derby"])        # not Chaddesden: only the 20
        self.assertEqual(notts["stops"], ["Beeston", "Nottingham"])   # not Toton, not Risley

    def test_the_spoke_points_between_its_members(self):
        derby, notts = dt.one_box_per_destination(self.borrowash())[0]
        self.assertEqual((derby["bearing"], notts["bearing"]), (283, 68))
        seam = [self.ext("A", "Kirkby", 350, []), self.ext("B", "Kirkby", 20, [])]
        self.assertEqual(dt.one_box_per_destination(seam)[0][0]["bearing"], 5)

    def test_every_leg_is_kept_so_the_time_can_be_the_fastest(self):
        derby = dt.one_box_per_destination(self.borrowash())[0][0]
        self.assertEqual(derby["_legs"], [("9", "9-from", "9-to"), ("20", "20-from", "20-to"),
                                          ("i4", "i4-from", "i4-to")])

    def test_a_shared_spoke_already_carrying_routes_keeps_them(self):
        ex = [self.ext("32", "Peterborough", 0, [], routes=["32", "X32"]),
              self.ext("33", "Peterborough", 10, [])]
        self.assertEqual(dt.one_box_per_destination(ex)[0][0]["routes"], ["32", "X32", "33"])

    def test_a_route_with_two_arms_to_one_place_is_one_badge(self):
        ex = [self.ext("5", "Ely", 0, ["Stretham"]), self.ext("5", "Ely", 15, ["Witchford"])]
        (box,), _ = dt.one_box_per_destination(ex)
        self.assertEqual((box.get("routes"), box["stops"]), (None, ["Ely"]))

    def test_buses_with_no_place_in_common_get_a_spoke_each(self):
        # claude-skills #475: St Ives' 9 and B, and St Neots' 18 beside the 905, which names nowhere
        ex = [self.ext("9", "Huntingdon", 260, ["Hemingford Grey", "Godmanchester"]),
              self.ext("B", "Huntingdon", 290, ["Wyton Airfield", "Hartford Hill"]),
              self.ext("905", "Huntingdon", 275, [])]
        out, apart = dt.one_box_per_destination(ex)
        self.assertEqual([(e["route"], e["bearing"], e["stops"]) for e in out],
                         [(e["route"], e["bearing"], e["stops"]) for e in ex])
        self.assertTrue(all("routes" not in e for e in out))
        self.assertEqual(apart, [])

    def test_the_shared_places_are_compared_before_they_are_thinned(self):
        # Craven Arms to Newtown: two thinned lists with nothing in common, six places shared
        long = ["Long Meadowend", "Aston", "Clunton", "Bishops Castle", "Lydham", "Churchstoke",
                "Montgomery", "Pentrehyling"]
        short = [p for p in long if p not in ("Long Meadowend", "Clunton")]
        ex = [self.ext("X81", "Newtown", 0, long[::2], _called=long + ["Newtown"]),
              self.ext("x81", "Newtown", 5, short[1::2], _called=short + ["Newtown"])]
        (box,), _ = dt.one_box_per_destination(ex)
        self.assertEqual(box["stops"], ["Aston", "Bishops Castle", "Churchstoke", "Montgomery", "Newtown"])

    def test_a_crowded_sheet_joins_the_split_that_costs_least(self):
        fill = [self.ext(f"F{i}", f"Town{i}", i * 30, []) for i in range(dt.SPLIT_MAX_SPOKES - 3)]
        ex = fill + [self.ext("1", "Ely", 0, ["A", "B"]), self.ext("2", "Ely", 9, ["C", "D"]),
                     self.ext("3", "March", 90, ["E"]), self.ext("4", "March", 99, [])]
        out, _ = dt.one_box_per_destination(ex)
        self.assertEqual(len(out), dt.SPLIT_MAX_SPOKES)
        self.assertEqual([e.get("routes") for e in out[-3:]], [None, None, ["3", "4"]])

    def test_splits_are_joined_until_the_sheet_is_not_refused(self):
        # Latchingdon and Whitley: the extra spoke took the room a panel needed
        seen = []

        def verdict(spokes):
            seen.append(len(spokes))
            bad = len(spokes) > 7
            return {"choice": "spread", "spread": {"silent": [], "blocked": int(bad)}}
        spokes, v = dt.rejoin_until_it_fits(9, lambda n: ["s"] * max(n, 6), verdict)
        self.assertEqual((len(spokes), seen, dt.sheet_refused(v)), (7, [8, 7], False))

    def test_when_joining_does_not_help_the_split_sheet_is_kept(self):
        bad = {"choice": "plain", "plain": {"silent": ["spoke-under-panel"], "blocked": 0}}
        self.assertTrue(dt.sheet_refused(bad))
        self.assertIsNone(dt.rejoin_until_it_fits(9, lambda n: ["s"] * max(n, 8), lambda s: bad))

    def test_spokes_joined_again_keep_route_order(self):
        # Marple to Stockport: 358 and 384 by Offerton, 383 by Bredbury, joined again on a full sheet
        fill = [self.ext(f"F{i}", f"Town{i}", i * 30, []) for i in range(dt.SPLIT_MAX_SPOKES)]
        ex = fill + [self.ext("358", "Stockport", 300, ["Offerton"]), self.ext("383", "Stockport", 305, ["Bredbury"]),
                     self.ext("384", "Stockport", 302, ["Offerton"])]
        out, _ = dt.one_box_per_destination(ex)
        self.assertEqual(out[-1]["routes"], ["358", "383", "384"])

    def test_one_name_on_opposite_sides_of_town_stays_two_boxes_and_says_so(self):
        ex = [self.ext("7", "Newport", 10, []), self.ext("8", "Newport", 170, [])]
        out, apart = dt.one_box_per_destination(ex)
        self.assertEqual([e["route"] for e in out], ["7", "8"])
        self.assertTrue(all("routes" not in e for e in out))
        self.assertEqual(len(apart), 1)
        self.assertIn("Newport", apart[0]); self.assertIn("160", apart[0])

    def test_one_name_lifted_on_two_sides_takes_each_ends_own_name(self):
        # Great Malvern, the fifth sample: the 42 and the 334 both said "The Malverns".
        ex = [self.ext("42", "The Malverns", 49, [], _own="Malvern Link"),
              self.ext("334", "The Malverns", 156, [], _own="Malvern Wells")]
        out, apart = dt.one_box_per_destination(ex)
        self.assertEqual([(e["route"], e["label"], e["stops"]) for e in out],
                         [("42", "Malvern Link", ["Malvern Link"]), ("334", "Malvern Wells", ["Malvern Wells"])])
        self.assertTrue(any("own end's name" in k for k in apart))

    def test_one_name_whose_ends_cannot_be_told_apart_stays_and_says_so(self):
        ex = [self.ext("7", "Newport", 10, [], _own="Newport"), self.ext("8", "Newport", 170, [], _own=None)]
        out, apart = dt.one_box_per_destination(ex)
        self.assertEqual([e["label"] for e in out], ["Newport", "Newport"])
        self.assertEqual(len(apart), 1)

    def test_a_flagged_name_is_never_merged(self):
        ex = [self.ext("1", "Somewhere <check>", 0, []), self.ext("2", "Somewhere <check>", 5, [])]
        out, _ = dt.one_box_per_destination(ex)
        self.assertEqual(len(out), 2)

    def test_control_distinct_destinations_are_left_exactly_as_they_were(self):
        ex = [self.ext("1", "Ely", 0, ["Stretham"]), self.ext("2", "March", 90, ["Chatteris"])]
        before = json.loads(json.dumps(ex))
        out, apart = dt.one_box_per_destination(ex)
        self.assertEqual((out, apart), (before, []))

    def test_a_route_folded_onto_another_box_keeps_its_panel_title(self):
        derby, notts = dt.one_box_per_destination(self.borrowash())[0]
        self.assertEqual(dt.describe_route("20", "Borrowash", [derby, notts], {}),
                         "Borrowash – Derby")
        self.assertEqual(dt.describe_route("i4", "Borrowash", [derby, notts], {}),
                         "Borrowash – Derby / Nottingham")


class ABoxWithAnUntimedBusPrintsNoTime(unittest.TestCase):
    """buses-data plan, 2026-11-29: Yatton's "Bristol ~85 min" was the X10 via Portishead,
    printed beside a B1 via Nailsea that could not be timed and is probably faster."""

    def timer(self, answers):
        return lambda r, frm, to: answers[r]

    def test_every_bus_timed_gives_the_fastest(self):
        legs = [("X10", "a", "b"), ("B1", "c", "d")]
        self.assertEqual(dt.box_minutes(legs, self.timer({"X10": (85, None), "B1": (40, None)})),
                         (40, []))

    def test_one_untimed_bus_leaves_the_box_without_a_time_and_names_it(self):
        legs = [("X10", "a", "b"), ("B1", "c", "d")]
        why = "fewer than 3 journeys between the drawn stops"
        self.assertEqual(dt.box_minutes(legs, self.timer({"X10": (85, None), "B1": (None, why)})),
                         (None, [("B1", why)]))

    def test_a_single_spoke_is_timed_as_before(self):
        self.assertEqual(dt.box_minutes([("9", "a", "b")], self.timer({"9": (22, None)})), (22, []))
        self.assertEqual(dt.box_minutes([("9", "a", "b")], self.timer({"9": (None, "no trips")})),
                         (None, [("9", "no trips")]))


class ThePublicPageAddress(unittest.TestCase):
    """public_page() is the town page's address printed on every unattended sheet
    (engine 1.0.1). The static site (buses-data plan C11) must make the same address
    from the same name, so the rule is pinned here, and two places of one name stay apart
    through their bracketed district."""

    def test_the_bracketed_district_keeps_two_places_of_one_name_apart(self):
        self.assertEqual(dt.public_page("Wootton (Bedford)"), "busmaps.uk/wootton-bedford")
        self.assertNotEqual(dt.public_page("Wootton (Bedford)"), dt.public_page("Wootton (West Northamptonshire)"))

    def test_apostrophes_ampersands_and_accents_become_plain_words(self):
        self.assertEqual(dt.public_page("Bishop's Castle"), "busmaps.uk/bishops-castle")
        self.assertEqual(dt.public_page("Queen’s Hills"), "busmaps.uk/queens-hills")
        self.assertEqual(dt.public_page("Brize Norton & Carterton"), "busmaps.uk/brize-norton-and-carterton")
        self.assertEqual(dt.public_page("Tarleton and Hesketh Bank"), "busmaps.uk/tarleton-and-hesketh-bank")

    def test_the_release_is_a_dotted_number(self):
        self.assertRegex(dt.ENGINE_RELEASE, r"^\d+\.\d+(\.\d+)?$")


class TheHouseStyle(unittest.TestCase):
    """Plan C15 (3 Dec 2026): what the hand maps carry and a drafted sheet lacked."""

    # item 3: the drawn direction, read off the drawn line, and no name stranded mid-map
    DIRS = [{"stops": ["far", "a", "b", "c"]}, {"stops": ["c", "b", "a", "far"]}]

    def test_the_drawn_direction_is_the_one_whose_stops_come_in_the_lines_order(self):
        path = {"stopT": {"a": {"i": 10}, "b": {"i": 20}, "c": {"i": 30}}}
        self.assertIs(dt.drawn_direction(self.DIRS, path), self.DIRS[0])
        path = {"stopT": {"a": {"i": 30}, "b": {"i": 20}, "c": {"i": 10}}}
        self.assertIs(dt.drawn_direction(self.DIRS, path), self.DIRS[1])
        self.assertIsNone(dt.drawn_direction(self.DIRS, {"stopT": {"a": {"i": 1}}}))
        self.assertIsNone(dt.drawn_direction(self.DIRS, None))

    def test_a_name_far_from_an_on_sheet_end_moves_to_the_exit(self):
        ll = {"far": [52.10, 0.0], "c": [52.00, 0.0]}
        # the line leaves the sheet at its START and ends on it, 11 km short of "far"
        path = {"pts": [[52.02, 0.0], [52.00, 0.0]], "contStart": True, "contEnd": False}
        notes = []
        out = dt.unstrand_ends({"end": "Far"}, path, {"start": "c", "end": "far"}, ll, notes)
        self.assertEqual(out, {"start": "Far"})
        self.assertIn("moved to the start", notes[0])

    def test_a_name_at_an_end_that_reaches_its_place_stays(self):
        ll = {"far": [52.001, 0.0]}
        path = {"pts": [[52.02, 0.0], [52.0, 0.0]], "contStart": True, "contEnd": False}
        self.assertEqual(dt.unstrand_ends({"start": "X", "end": "Far"}, path, {"start": "s", "end": "far"}, ll),
                         {"start": "X", "end": "Far"})

    def test_a_stranded_name_with_nowhere_to_go_is_left_off(self):
        ll = {"far": [52.10, 0.0]}
        path = {"pts": [[52.02, 0.0], [52.0, 0.0]], "contStart": False, "contEnd": False}
        notes = []
        self.assertEqual(dt.unstrand_ends({"end": "Far"}, path, {"start": "s", "end": "far"}, ll, notes), {})
        self.assertIn("left off", notes[0])

    # item 6: via X & Y, and a subtitle that fits its column
    def test_via_names_the_first_two_places_past_the_town(self):
        ext = [{"route": "66", "label": "St Neots", "stops": ["Huntingdon", "Brampton", "Buckden",
                                                              "Diddington", "St Neots"]}]
        self.assertEqual(dt.describe_via("66", "Huntingdon", ext), ["Brampton", "Buckden"])
        self.assertEqual(dt.describe_via("9", "Huntingdon", ext), [])
        self.assertEqual(dt.describe_via("66a", "Huntingdon", ext, {"66a": "66"}), ["Brampton", "Buckden"])

    # item 5: a line the feed registers only to Christmas is not "certain dates only"
    def test_a_line_short_of_weeks_only_by_its_registration_is_tiered_by_headways(self):
        # Lower Shiplake on the C15 proving sample, as S1 measured it
        doc = {"frequencyBasis": {"from": "2026-11-30", "weeksSampled": 12},
               "services": {"28": {"weeksActive": 4, "validFrom": "20261127", "validTo": "20261224"},
                            "F14": {"weeksActive": 3, "validFrom": "20261201", "validTo": "20270101"},
                            "850": {"weeksActive": 12, "validFrom": "20261127", "validTo": "20270827"},
                            "X": {"weeksActive": 2, "validFrom": "20261127", "validTo": "20270827"}}}
        # S1 writes a LIST of services, each naming its route (the first cut read only a dict and
        # threw on every real build); both shapes are read
        as_list = {"frequencyBasis": doc["frequencyBasis"],
                   "services": [dict(v, route=k) for k, v in doc["services"].items()]}
        out, lifted = dt.horizon_services(as_list)
        self.assertEqual(lifted, ["28"])
        weeks = {x["route"]: x["weeksActive"] for x in out["services"]}
        self.assertEqual(weeks, {"28": None, "F14": 3, "850": 12, "X": 2})
        out, lifted = dt.horizon_services(doc)
        self.assertEqual(lifted, ["28"])
        self.assertIsNone(out["services"]["28"]["weeksActive"])
        self.assertEqual(dt.horizon_services({"services": {}}), ({"services": {}}, []))

    def test_via_never_names_the_town_spelt_another_way(self):
        # the C15 proving sample: Shipston-on-Stour's sheet read "via Shipston on Stour" four times
        ext = [{"route": "50", "label": "Chipping Norton",
                "stops": ["Shipston on Stour", "Long Compton", "Chipping-Norton", "Chipping Norton"]}]
        self.assertEqual(dt.describe_via("50", "Shipston-on-Stour", ext), ["Long Compton"])
        # the C15 proving sample: "via Sunbury" on Sunbury-on-Thames; a longer name is another place
        ext = [{"route": "235", "label": "Brentford",
                "stops": ["Sunbury", "Feltham", "Hampton Court", "Brentford"]}]
        self.assertEqual(dt.describe_via("235", "Sunbury-on-Thames", ext), ["Feltham", "Hampton Court"])
        self.assertEqual(dt.describe_via("235", "Hampton", ext), ["Sunbury", "Feltham"])
        ext = [{"route": "33", "label": "Hereford", "stops": ["Bridstow", "Winters Cross", "Hereford"]}]
        self.assertEqual(dt.describe_via("33", "Wilton and Bridstow", ext), ["Winters Cross"])

    def test_a_subtitle_too_long_for_its_column_loses_the_vias_before_the_phrase(self):
        self.assertEqual(dt.panel_subtitle("Daily", ["Brampton", "Buckden"], ""), "Daily · via Brampton & Buckden")
        long = dt.panel_subtitle("Mon & Fri", ["Godmanchester", "Hemingford Grey"], "morning and evening only")
        self.assertTrue(long.endswith("morning and evening only"))
        self.assertLessEqual(dt.text_mm(long, dt.SUB_SIZE_MM), dt.SUB_BUDGET_MM)
        self.assertNotIn("Hemingford Grey", long)
        self.assertEqual(dt.panel_subtitle("Mon-Sat", [], ""), "Mon-Sat")

    def test_a_route_the_data_lists_for_days_says_until_not_a_weekday(self):
        """SC-09: gtfs_query.py's daysUntil replaces the one Friday the feed happened to hold."""
        self.assertEqual(dt.panel_days({"days": "Fri", "daysUntil": "20261218"}), "until 18 December 2026")
        self.assertEqual(dt.panel_days({"days": "Mon-Sat"}), "Mon-Sat")
        self.assertEqual(dt.panel_days({}), "")

    # item 1: a vertex every 40 m, so parallel tracks bend together under the focus
    def test_densify_puts_a_vertex_every_forty_metres_and_keeps_the_ends(self):
        seg = [[52.0, 0.0], [52.01, 0.0]]                        # about 1.1 km
        out = dt.densify(seg)
        self.assertEqual((out[0], out[-1]), (seg[0], seg[1]))
        gaps = [dt.km_between(a[0], a[1], b[0], b[1]) * 1000 for a, b in zip(out, out[1:])]
        self.assertLessEqual(max(gaps), dt.DENSIFY_M)
        self.assertEqual(dt.densify([[52.0, 0.0], [52.0001, 0.0]]), [[52.0, 0.0], [52.0001, 0.0]])

    # item 4: the register's sheet lines as one searched note
    def test_the_feed_lacks_note_is_one_searched_block(self):
        n = dt.feed_lacks_notes([{"line": "Dial-a-Ride (FACT): 01354 661234"}, {"route": "x"}], "Ramsey")
        self.assertEqual(len(n), 1)
        self.assertEqual(n[0]["text"], "Also serving Ramsey, not on this map:")
        self.assertEqual([p["text"] for p in n[0]["then"]], ["Dial-a-Ride (FACT): 01354 661234"])
        self.assertFalse({"x", "y", "at"} & set(n[0]))           # no position: note_place.js finds one
        self.assertEqual(dt.feed_lacks_notes(None, "Ramsey"), [])

    # item 2: who shares roads with whom, for the register
    def test_lines_sharing_road_cells_are_neighbours(self):
        pts = lambda lat0: [[lat0 + i * 0.0005, 0.0] for i in range(40)]
        paths = {"routes": {"A": {"pts": pts(52.0)}, "B": {"pts": pts(52.0)}, "C": {"pts": pts(53.0)}}}
        nb = dt.lane_neighbours(paths, ["A", "B", "C"])
        self.assertEqual(nb, {"A": {"B"}, "B": {"A"}, "C": set()})


class TheFrameHoldsTheHubAndTheRiver(unittest.TestCase):
    """plan C16 item 7, engine 1.2: frame_include()."""
    A = [52.33, -0.18]                       # the anchor
    LL = {"anchor": [52.33, -0.18], "hub": [52.322, -0.18], "far": [52.40, -0.18]}

    def test_the_busiest_stop_gets_a_square_when_it_is_not_the_anchor(self):
        intown = {"1": ["hub", "anchor"], "2": ["hub"], "3": ["hub", "far"]}
        got = dt.frame_include(intown, self.LL, self.A, [], {}, 1.2)
        self.assertEqual(len(got), 4)
        lats = sorted({p[0] for p in got})
        self.assertAlmostEqual((lats[0] + lats[1]) / 2, 52.322, places=5)

    def test_a_busiest_stop_out_of_reach_or_at_the_anchor_adds_nothing(self):
        self.assertEqual(dt.frame_include({"1": ["far"], "2": ["far"]}, self.LL, self.A, [], {}, 1.2), [])
        self.assertEqual(dt.frame_include({"1": ["anchor"], "2": ["anchor"]}, self.LL, self.A, [], {}, 1.2), [])

    def test_the_nearest_point_of_a_river_in_reach_is_held_and_a_road_is_not(self):
        feats = [{"key": "river", "type": "river"}, {"key": "a1", "type": "road"}]
        geo = {"river": [[[52.32, -0.20], [52.325, -0.18], [52.32, -0.16]]], "a1": [[[52.331, -0.18]]]}
        self.assertEqual(dt.frame_include({}, self.LL, self.A, feats, geo, 1.2), [[52.325, -0.18]])
        self.assertEqual(dt.frame_include({}, self.LL, self.A, feats, geo, 0.3), [])

    def test_a_busier_stop_in_the_next_town_is_not_the_hub(self):
        # Isham (the c16-first sample): its busiest in-reach stop is in Burton Latimer, and
        # framing it packed Burton Latimer's badges against the sheet's edge.
        intown = {"1": ["hub", "anchor"], "2": ["hub"], "3": ["hub"]}
        elsewhere = lambda a: False if a == "hub" else True
        self.assertEqual(dt.frame_include(intown, self.LL, self.A, [], {}, 1.2, in_town=elsewhere), [])
        # NaPTAN not knowing the stop keeps it, as before the test existed
        self.assertEqual(len(dt.frame_include(intown, self.LL, self.A, [], {}, 1.2, in_town=lambda a: None)), 4)


class AMergedVariantIsNamedOnItsLeadsRow(unittest.TestCase):
    """plan C16 item 10, engine 1.2: panel_subtitle()'s `also`."""

    def test_the_variant_is_named_after_the_frequency_phrase(self):
        self.assertEqual(dt.panel_subtitle("Mon-Fri", [], "gaps of over two hours", "ZIP3 runs the same way"),
                         "Mon-Fri · gaps of over two hours · ZIP3 runs the same way")

    def test_the_vias_give_way_before_the_variant_does(self):
        long = ["Somewhere Very Long Indeed", "And Another Long Place Name"]
        got = dt.panel_subtitle("Mon-Sat", long, "gaps of over two hours", "301S & 301V run the same way")
        self.assertTrue(got.endswith("301S & 301V run the same way"), got)
        self.assertNotIn("And Another", got)

    def test_without_a_variant_nothing_changes(self):
        self.assertEqual(dt.panel_subtitle("Daily", ["Ely"], ""), "Daily · via Ely")

    def test_a_variant_on_other_days_than_its_lead_says_which(self):
        """Engine 1.2.7. Ramsey's row read "Mon-Fri · 301S & 301V & 301X run the same way", so a
        reader took it that no bus runs on a Saturday, and the 301S runs on nothing else."""
        days = {"301": "Mon-Fri", "301S": "Sat", "301V": "Mon-Fri", "301X": "Mon-Sat"}
        self.assertEqual(dt.family_note("301", ["301X", "301S", "301V"], days),
                         "also 301V; 301S (Sat); 301X (Mon-Sat)")

    def test_variants_on_the_same_other_days_are_named_once(self):
        """Engine 1.2.11. The feed of 18 December gave Ramsey's 301S and 301X the same days, and
        "also 301S (Tue, Wed, Thu, Sat), 301V & 301X (Tue, Wed, Thu, Sat)" said them twice and
        read as if the Mon-Fri 301V ran on 301X's days."""
        tws = "Tue, Wed, Thu, Sat"
        days = {"301": "Mon-Fri", "301S": tws, "301V": "Mon-Fri", "301X": tws}
        self.assertEqual(dt.family_note("301", ["301X", "301S", "301V"], days),
                         f"also 301V; 301S & 301X ({tws})")
        self.assertEqual(dt.family_note("301", ["301S", "301X"], days), f"also 301S & 301X ({tws})")

    def test_variants_on_the_lead_s_days_keep_the_short_form(self):
        self.assertEqual(dt.family_note("ZIP2", ["ZIP3"], {"ZIP2": "Mon-Fri", "ZIP3": "Mon-Fri"}),
                         "ZIP3 runs the same way")
        self.assertEqual(dt.family_note("7", ["7C", "7B"], {"7": "Daily"}), "7B & 7C run the same way")


class TheFeaturesReachAsFarAsTheStreets(unittest.TestCase):
    """feature_box(): March's A141 on busmaps' 4 December 2026 sheet stopped 500 m short of Peas
    Hill Roundabout, because the features were asked for in the POI box and the streets in the
    wider road box."""

    POI = {"s": 52.5276, "n": 52.5676, "w": 0.0678, "e": 0.1238}

    def box(self, content):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        p = os.path.join(d, "roads_geo.json")
        if content is not None:
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(content)
        return dt.feature_box(self.POI, p)

    def test_the_road_box_widens_the_feature_box(self):
        got = self.box(json.dumps({"bbox": [52.5192, 0.0509, 52.5851, 0.1045], "ways": []}))
        self.assertEqual(got, {"s": 52.5192, "w": 0.0509, "n": 52.5851, "e": 0.1238})

    def test_it_never_narrows_the_poi_box(self):
        got = self.box(json.dumps({"bbox": [52.54, 0.09, 52.55, 0.10]}))
        self.assertEqual(got, self.POI)

    def test_no_readable_road_box_is_the_poi_box(self):
        for content in (None, "not json", json.dumps({"bbox": [1, 2]}), json.dumps([1, 2, 3, 4])):
            self.assertEqual(self.box(content), self.POI, content)


class AThroughRouteIsTitledThroughTheTown(unittest.TestCase):
    """Chatteris, 13 Dec 2026: "Chatteris – St Ives / March" read as a bus to one or the other."""

    EXT = [{"route": "302", "label": "St Ives"}, {"route": "302", "label": "March"},
           {"route": "B", "label": "Manea"}, {"route": "B", "label": "Wisbech"}]

    def test_a_through_route_names_the_town_between_its_ends(self):
        self.assertEqual(dt.describe_route("302", "Chatteris", self.EXT, {}, None, {"302"}),
                         "St Ives – Chatteris – March")

    def test_a_route_ending_in_the_town_keeps_the_slash(self):
        self.assertEqual(dt.describe_route("B", "Chatteris", self.EXT, {}, None, {"302"}),
                         "Chatteris – Manea / Wisbech")

    def test_without_through_nothing_changes(self):
        self.assertEqual(dt.describe_route("302", "Chatteris", self.EXT, {}), "Chatteris – St Ives / March")

    def test_a_through_route_with_one_spoke_names_its_near_end_too(self):
        """Talke's 36 starts at Clough Hall in Kidsgrove, too near for a spoke."""
        def title(start, town="Talke", end="Hanley", near=None):
            return dt.describe_route("36", town, [{"route": "36", "label": "Hanley"}], {"36": {"start": start, "end": end}},
                                     None, set(), None, {"36": {start, end} if near is None else near})
        self.assertEqual(title("Kidsgrove"), "Kidsgrove – Talke – Hanley")
        self.assertEqual(title("Kidsgrove", near={"Hanley"}), "Talke – Hanley", "it does not end in Kidsgrove itself")
        # The spoke and the arrow call the far end by two names: which is the near one is not known.
        self.assertEqual(title("Kidsgrove", end="Stoke-on-Trent"), "Talke – Hanley")
        for near, town in (("Blandford", "Blandford Forum"), ("Bishops Cleeve", "Bishop's Cleeve"),
                           ("Bowness on Windermere", "Bowness-on-Windermere"), ("Old Felixstowe", "Felixstowe")):
            self.assertEqual(title(near, town), f"{town} – Hanley")

    def test_an_end_in_a_citys_suburb_across_the_village_is_not_the_city(self):
        """Nether Poppleton's 5 ends in Acomb, filed under York, and York is the other way."""
        namer = _namer(self, [_stop("T001", "Town"), _stop("A001", "Acomb", "York"), _stop("K001", "Clough", "Kidsgrove"),
                              _stop("P001", "Brow", "Town")],
                       ipn=[("BUA", "York", *_at(3)), ("BUA", "Kidsgrove", *_at(1)), ("BUA", "Town", *_at(0)), ("LOC", "Brow", *_at(0.3))])
        ll = {"T001": _at(0), "A001": _at(0.5), "K001": _at(0.5), "P001": _at(0.3)}
        near = lambda *stops: dt.near_ends({"canonical": [{"stops": list(stops)}]}, ll, namer, "Town")
        self.assertEqual(near("A001", "T001", "K001"), {"Kidsgrove"})
        self.assertEqual(near("P001", "T001", "A001"), set())

    def test_through_routes_reads_the_patterns(self):
        chains = {"302": {"directions": [{"stops": ["M1", "T001", "T002", "S1"]}]},
                  "303": {"directions": [{"stops": ["H1", "T001"]}, {"stops": ["T002", "H1"]}]},
                  "9": {"directions": [{"stops": ["X1", "N001", "X2"]}]}}
        self.assertEqual(dt.through_routes(chains, ("T00",)), {"302"})
        self.assertEqual(dt.through_routes(chains, ("T00",), {"N001"}), {"302", "9"})


class TheLineRunsToTheTownsTerminus(unittest.TestCase):
    """Chatteris's 303: four trips end at the edge of town, one runs on to the terminus."""

    def setUp(self):
        trips, times = [], []
        def trip(tid, did, stops):
            trips.append({"route_id": "R", "service_id": "S", "trip_id": tid,
                          "trip_headsign": "x", "direction_id": did})
            for seq, sid in enumerate(stops):
                times.append({"trip_id": tid, "stop_id": sid, "stop_sequence": str(seq),
                              "arrival_time": "09:00:00", "departure_time": "09:00:00"})
        short = ["H1", "H2", "T001"]                       # to the edge of town
        for n in range(4):
            trip(f"in{n}", "0", short)
        trip("in-long", "0", short + ["T002", "T003"])     # on to the terminus
        trip("in-detour", "0", short + ["T002", "T003", "Y9"])  # longer, and out again: not an extension
        for n in range(3):
            trip(f"out{n}", "1", ["T003", "T002", "T001", "H2", "H1"])
        path = os.path.join(_stubs.scratch("draft-town-terminus-"), "g.sqlite")
        stops = [{"stop_id": s, "stop_name": s, "stop_lat": "52.4", "stop_lon": "0.05"}
                 for s in ("H1", "H2", "T001", "T002", "T003", "Y9")]
        _stubs.gtfs_db(path, {"routes": [{"route_id": "R", "route_short_name": "303"}],
                              "stops": stops, "trips": trips, "stop_times": times})
        self.db = path

    def test_the_modal_pattern_is_carried_on_to_the_terminus_through_town_stops_only(self):
        out = dt.gtfs_full_chains(self.db, ["303"], ("T00",))
        dirs = out["303"]["directions"]
        self.assertEqual(dirs[0]["stops"], ["H1", "H2", "T001", "T002", "T003"])
        self.assertEqual(dirs[1]["stops"], ["T003", "T002", "T001", "H2", "H1"])


class ATieGoesToTheJourneyThatCarriesOn(unittest.TestCase):
    """St Ives' 9 (30 Dec 2026): six journeys, six patterns, and the line and the title were whichever came first."""

    def chains(self, *patterns):
        trips, times = [], []
        for p, (n, stops) in enumerate(patterns):
            for k in range(n):
                trips.append({"route_id": "R", "service_id": "S", "trip_id": f"{p}-{k}", "trip_headsign": "x", "direction_id": "0"})
                times += [{"trip_id": f"{p}-{k}", "stop_id": s, "stop_sequence": str(i), "arrival_time": "09:00:00",
                           "departure_time": "09:00:00"} for i, s in enumerate(stops)]
        db = os.path.join(_stubs.scratch("draft-town-tie-"), "g.sqlite")
        _stubs.gtfs_db(db, {"routes": [{"route_id": "R", "route_short_name": "9"}], "trips": trips, "stop_times": times,
                            "stops": [{"stop_id": s, "stop_name": s, "stop_lat": "52.3", "stop_lon": "0.1"}
                                      for s in sorted({s for _n, p in patterns for s in p})]})
        return dt.gtfs_full_chains(db, ["9"], ("T00",))["9"]["directions"][0]["stops"]

    SHORT, FULL, LOOP = ["T001", "HEM1", "HEM2"], ["T001", "HEM1", "HEM2", "GOD1", "HUNT1"], ["T001", "FEN1", "HIL1", "KNA1", "ELS1", "T001"]

    def test_the_same_stops_and_on_is_the_one_drawn(self):
        self.assertEqual(self.chains((1, self.SHORT), (1, self.FULL), (1, self.LOOP)), self.FULL)

    def test_a_pattern_most_journeys_run_is_not_lengthened(self):
        self.assertEqual(self.chains((3, self.SHORT), (1, self.FULL)), self.SHORT)

    def test_a_tie_with_a_different_road_is_not_settled_by_length(self):
        self.assertEqual(self.chains((1, self.SHORT), (1, self.LOOP)), self.SHORT)


class TheTownsOwnRouteOfThatNumber(unittest.TestCase):
    """Fulbeck's 1 (17 Dec 2026): its stop-number block reaches Skegness, whose own 1 runs more often."""

    def setUp(self):
        trips, times = [], []
        def trip(tid, rid, did, stops):
            trips.append({"route_id": rid, "service_id": "S", "trip_id": tid, "trip_headsign": "x", "direction_id": did})
            for seq, sid in enumerate(stops):
                times.append({"trip_id": tid, "stop_id": sid, "stop_sequence": str(seq),
                              "arrival_time": "09:00:00", "departure_time": "09:00:00"})
        trip("ours", "R1", "0", ["G1", "B00TOWN", "L1"])
        for n in range(5):
            trip(f"theirs{n}", "R2", "0", ["B00SKEG1", "B00SKEG2"])
        self.db = os.path.join(_stubs.scratch("draft-town-circle-"), "g.sqlite")
        _stubs.gtfs_db(self.db, {"routes": [{"route_id": r, "route_short_name": "1"} for r in ("R1", "R2")],
                                 "stops": [{"stop_id": s, "stop_name": s, "stop_lat": "53.0", "stop_lon": "0.1"}
                                           for s in ("G1", "L1", "B00TOWN", "B00SKEG1", "B00SKEG2")],
                                 "trips": trips, "stop_times": times})

    def test_only_a_journey_that_calls_in_the_circle_is_the_towns(self):
        got = dt.gtfs_full_chains(self.db, ["1"], ("B00",), ["B00TOWN"])["1"]
        self.assertEqual([d["stops"] for d in got["directions"]], [["G1", "B00TOWN", "L1"]])
        self.assertEqual(sorted(got["reach"]), ["L1"])

    def test_without_a_circle_the_block_is_still_asked(self):
        got = dt.gtfs_full_chains(self.db, ["1"], ("B00",))["1"]
        self.assertEqual([d["stops"] for d in got["directions"]], [["B00SKEG1", "B00SKEG2"]])


class WhereEachBusGoesIsKnownBeforeAnyRefusal(unittest.TestCase):
    """16 Dec 2026: a town that is not drawn has a page too, and it lists where its buses go."""

    def setUp(self):
        self.names = ["Aby", "Bby", "Cby", "Dby", "Eby", "Fby", "Gby"]
        self.namer = _namer(self, [_stop("T001", "Town"), _stop("T002", "Town"), _stop("W001", "Westby")]
                            + [_stop(f"E{i:03}", n) for i, n in enumerate(self.names)])
        self.ll = {"T001": _at(0), "T002": _at(0.1), "W001": _at(-1),
                   **{f"E{i:03}": _at(1 + i) for i in range(7)}}

    def _dest(self, **routes):
        chains = {r: {"directions": [{"stops": list(d)} for d in dirs],
                      "canonical": [{"stops": list(d)} for d in dirs]} for r, dirs in routes.items()}
        return dt.route_destinations(list(routes), chains, self.ll, ("T00",), "T001", self.namer, "Town")

    def test_a_through_route_has_both_ends_and_the_sheets_title(self):
        got = self._dest(R=[["W001", "T001", "E000"], ["E000", "T001", "W001"]])
        self.assertEqual(sorted(sp["places"][-1] for sp in got["spokes"]), ["Aby", "Westby"])
        self.assertIn(got["where"]["R"], ("Aby – Town – Westby", "Westby – Town – Aby"))

    def test_a_route_is_credited_with_a_listed_place_its_own_spoke_had_no_room_for(self):
        """Seven places out, and a spoke ticks MAX_INTERMEDIATE and the end. A place another bus's
        spoke names is on this bus's road too, so the reader is told both go there."""
        far = ["T001"] + [f"E{i:03}" for i in range(7)]
        alone = self._dest(L=[far])["spokes"][0]["places"]
        self.assertEqual(len(alone), dt.MAX_INTERMEDIATE + 1)
        missed = next(n for n in self.names if n not in alone)
        stop = f"E{self.names.index(missed):03}"
        got = self._dest(L=[far], S=[["T001", stop]])
        self.assertEqual([sp["places"] for sp in got["spokes"] if sp["routes"] == ["L"]],
                         [[n for n in self.names if n in alone or n == missed]])

    def test_a_town_service_is_one_and_a_loop_names_its_farthest_place(self):
        got = self._dest(T=[["T001", "T002"]], LOOP=[["T001", "E000", "E001", "T002"]])
        self.assertEqual(got["where"], {"T": "Town Town Service", "LOOP": "Circular via Bby"})
        self.assertEqual(got["spokes"], [{"routes": ["LOOP"], "places": ["Aby", "Bby"]}])

    def test_a_loop_inside_a_longer_route_adds_its_places_and_keeps_the_title(self):
        """St Ives' 9: out one way, and round by Hilton and Elsworth on the way back through."""
        got = self._dest(R=[["T001", "E000", "E001", "T002", "W001"]])
        self.assertEqual(got["where"], {"R": "Town – Westby"})
        self.assertEqual(sorted(p for sp in got["spokes"] for p in sp["places"]), ["Aby", "Bby", "Westby"])

    def test_a_route_the_feed_lists_only_into_town_is_read_backwards(self):
        """High Wycombe's 158 said Marlow in one table, and Marlow was not in the other."""
        got = self._dest(R=[["E001", "E000", "T001"]])
        self.assertEqual(got, {"where": {"R": "Town – Bby"}, "spokes": [{"routes": ["R"], "places": ["Aby", "Bby"]}]})

    def test_a_route_with_no_journey_in_reach_is_left_out(self):
        self.assertEqual(self._dest(X=[]), {"where": {}, "spokes": []})

    def _arms(self, dirs, reach):
        chain = {"directions": [{"stops": list(d)} for d in dirs], "canonical": [{"stops": list(d)} for d in dirs]}
        if reach is not None:
            chain["reach"] = {s: self.ll[s] for s in reach}
        arms = dt.route_arms(chain, self.ll, ("T00",), self.ll["T001"], self.namer, "Town")
        title = dt.title_facts(chain, arms, self.ll, ("T00",), self.ll["T001"], self.namer, "Town")
        return [[a["label"] for a in side] for side in arms], title, chain

    def test_a_route_whose_usual_journeys_end_in_town_has_a_spoke_where_one_runs_out(self):
        """St Ives' 69: the modal journeys both come in, and one a day goes back to Boxworth."""
        got, title, _c = self._arms([["E001", "E000", "T001"]], ["T002", "E000", "E001"])
        self.assertEqual((got, title), ([["Bby"], []], None))

    def test_a_bus_that_only_comes_in_has_no_spoke_no_arrow_and_says_so(self):
        """Worthington's 961: a spoke would send somebody to wait for a bus that never comes."""
        got, title, chain = self._arms([["E001", "E000", "T001"]], [])
        self.assertEqual((got, title), ([[], ["Bby"]], "Bby – Town"))
        self.assertIsNone(dt.termini_for_route(chain, self.ll, ("T00",), self.namer, "Town"))
        self.assertEqual(dt.describe_route("R", "Town", [], {}, None, None, {"R": title}), "Bby – Town")

    def test_the_second_road_of_a_through_route_is_judged_the_same_way(self):
        got, title, _c = self._arms([["W001", "T001", "E000"]], ["E000"])
        self.assertEqual((got, title), ([["Aby"], ["Westby"]], None))

    def test_out_to_another_stop_of_the_place_counts_and_a_town_page_lists_no_place_unreached(self):
        self.namer.naptan["E901"] = ("Bby", None)
        self.ll["E901"] = _at(2.2)
        self.assertEqual(self._arms([["E001", "E000", "T001"]], ["E901"])[0], [["Bby"], []])
        chain = self._arms([["E001", "E000", "T001"]], [])[2]
        got = dt.route_destinations(["R"], {"R": chain}, self.ll, ("T00",), "T001", self.namer, "Town")
        self.assertEqual(got, {"where": {"R": "Bby – Town"}, "spokes": []})

    def _circle(self, stops):
        """A bus from Eastby round through Town: E on one road, N on the other."""
        for i in range(3):
            self.ll[f"N{i:03}"] = [x + 0.02 for x in _at(1 + i)]
            self.namer.naptan[f"N{i:03}"] = ("Northby", None)
        got, title, _c = self._arms([stops], stops)
        return title, dt.describe_route("R", "Town", [{"route": "R", "label": "Cby"}], {}, None, None, {"R": title})

    def test_a_circular_bus_from_elsewhere_says_where_it_comes_round_from(self):
        """Talke's 3: out of Hanley by one road, home by another (Peter, 22 December 2026)."""
        title, row = self._circle(["E002", "E001", "E000", "T001", "N000", "N001", "N002", "E002"])
        self.assertEqual((title, row), ("Circular from Cby", "Circular from Cby"))

    def test_out_and_back_by_one_road_is_not_a_circle(self):
        title, row = self._circle(["E002", "E001", "E000", "T001", "E000", "E001", "E002"])
        self.assertEqual((title, row), (None, "Town – Cby"))

    def test_a_bus_that_ends_elsewhere_or_starts_in_town_is_not_a_circle(self):
        self.assertIsNone(self._circle(["E002", "E001", "E000", "T001", "N000", "N001", "N002"])[0])
        self.assertEqual(self._circle(["T001", "E000", "E001", "E002", "N002", "N001", "N000", "T001"])[0],
                         "Circular via Northby")

    def test_a_route_that_ends_in_the_towns_own_outlying_part_is_a_town_service(self):
        """St Neots' 61 ends in Eynesbury, which NaPTAN files under St Neots."""
        self.namer.naptan["P001"] = ("Parton", "Town")
        self.ll["P001"] = _at(0.8)
        got, title, _c = self._arms([["T001", "P001"]], ["P001"])
        self.assertEqual((got, title), ([[], []], "Town Town Service"))

    def test_a_route_that_only_comes_in_folds_only_with_another_from_the_same_place(self):
        out = ([{"label": "Bby", "stops": ["Aby", "Bby"]}], [])
        inward = ([], [{"label": "Bby", "stops": ["Aby", "Bby"]}])
        self.assertFalse(dt._same_road(dt.family_spoke(inward), dt.family_spoke(out)))
        self.assertTrue(dt._same_road(dt.family_spoke(inward), dt.family_spoke(inward)))
        self.assertIsNone(dt.family_spoke(([], [])))

    def test_the_gate_is_told_the_families_before_it_can_stop_the_town(self):
        with open(dt.__file__, encoding="utf-8") as fh:
            main = fh.read().split("\ndef main():", 1)[1]
        self.assertLess(main.index('"--corridors", corridors'), main.index('if band == "RED":'))

    def test_the_record_is_written_before_the_census_can_refuse(self):
        """Read off the source: no fixture runs main(). The three refusals all come after the S1
        commit that declares destinations.json."""
        with open(dt.__file__, encoding="utf-8") as fh:
            main = fh.read().split("\ndef main():", 1)[1]
        commit = main.index('node("stage.js", "commit", "S1"')
        self.assertLess(main.index("dest = route_destinations("), commit)
        for refusal in ("if census_code == 1:", 'if band == "RED":', "t6_refused, t6_lines ="):
            self.assertLess(commit, main.index(refusal), refusal)


class ALoopIsDrawnByItsWayOut(unittest.TestCase):
    """Ramsey's X31 (17 Dec 2026) comes in by Forty Foot and goes out by Bury. Its line was drawn along
    the way in, so "to Peterborough" stood on a road no bus goes to Peterborough by."""

    REACH = 1.5
    OUT = [[52.45, -0.11], [52.45, -0.14], [52.45, -0.17]]       # west, and away
    NORTH = [[52.49, -0.11], [52.48, -0.11], [52.47, -0.11], [52.46, -0.11], [52.45, -0.11]]   # in from the north

    def _path(self, *legs, start=True, end=True):
        return {"pts": [p for leg in legs for p in leg], "contStart": start, "contEnd": end}

    def _in(self, path, ways, lines):
        return dt.only_comes_in(path, ways, lines, ANCHOR, self.REACH)

    def test_a_start_no_journey_leaves_by_is_the_way_in(self):
        self.assertTrue(self._in(self._path(self.NORTH, self.OUT[1:]), [self.OUT], [self.OUT]))

    def test_a_start_one_journey_does_leave_by_is_a_way_out(self):
        back = self.NORTH[::-1]
        self.assertFalse(self._in(self._path(self.NORTH, self.OUT[1:]), [self.OUT, back], [self.OUT, back]))

    def test_a_way_out_that_was_not_matched_as_far_as_it_goes_is_judged_by_its_bearing(self):
        back = self.NORTH[::-1]
        self.assertFalse(self._in(self._path(self.NORTH, self.OUT[1:]), [self.OUT, back], [self.OUT, None]))
        self.assertFalse(self._in(self._path(self.NORTH, self.OUT[1:]), [self.OUT, back], [self.OUT, back[:2]]))

    def test_a_journey_in_that_ends_in_the_town_is_no_way_out(self):
        """St Ives' 301V, rooted on its Bus Station: one journey in from Holywell ends there."""
        ends_here = self.NORTH + [ANCHOR]
        self.assertTrue(self._in(self._path(self.NORTH, self.OUT[1:]), [self.OUT, ends_here], [self.OUT, ends_here]))

    def test_a_route_with_no_known_way_out_is_left_alone(self):
        self.assertFalse(self._in(self._path(self.NORTH, self.OUT[1:]), [], []))

    def test_a_line_starting_at_its_own_terminus_off_the_sheet_is_judged_too(self):
        """Troon's 49S starts at a real terminus 2.8 km out, so nothing is said to continue."""
        path = self._path(self.NORTH, self.OUT[1:], start=False, end=False)
        self.assertTrue(self._in(path, [self.OUT], [self.OUT]))

    def test_an_end_inside_the_town_is_no_exit(self):
        inside = self._path(self.NORTH[3:], self.OUT[1:], start=False)
        self.assertIsNone(dt.line_exit(inside, "start", ANCHOR, self.REACH))
        self.assertIsNotNone(dt.line_exit(inside, "end", ANCHOR, self.REACH))

    def test_the_other_direction_is_drawn_only_where_it_is_known_to_go_out(self):
        self.assertEqual(dt.way_to_draw(["in", "ends in town", "out"], 0, {1: None, 2: False}.get), 2)
        self.assertIsNone(dt.way_to_draw(["in", "ends in town"], 0, {1: None}.get))
        self.assertIsNone(dt.way_to_draw(["in", "also in"], 0, {1: True}.get))

    def _ways_out(self, ways):
        """Two directions: 0 in from the north to the town, 1 from the town out to the west."""
        s2 = _stubs.scratch("draft-town-ways-")
        with open(os.path.join(s2, "routes_paths.json"), "w", encoding="utf-8") as fh:
            json.dump({"routes": {"X31": self._path(self.NORTH, end=False)}}, fh)
        ll = {f"N{i}": p for i, p in enumerate(self.NORTH)}
        ll.update({f"W{i}": p for i, p in enumerate(self.OUT)})
        chains = {"X31": {"directions": [{"name": "in", "stops": [f"N{i}" for i in range(5)]},
                                         {"name": "out", "stops": [f"W{i}" for i in range(3)]}], "ways": ways}}
        laid = dt.way_lines
        self.addCleanup(setattr, dt, "way_lines", laid)
        dt.way_lines = lambda _s2, jobs: {k: self._path(v, start=False) for k, v in jobs.items()}
        return dt.ways_out(s2, chains, ll, ANCHOR, self.REACH)

    def test_the_x31_is_turned_round_and_an_ordinary_route_is_not(self):
        first, lines = self._ways_out([self.OUT])
        self.assertEqual((first, lines), ({"X31": 1}, {"X31": [self.OUT]}))
        self.assertEqual(self._ways_out([self.OUT, self.NORTH[::-1]])[0], {})


class TheFeedsWaysOutAreKept(unittest.TestCase):
    """gtfs_full_chains keeps one pattern per direction; `ways` is every road a journey leaves by."""

    def test_each_distinct_stretch_from_town_outward_commonest_first(self):
        trips, times = [], []
        runs = [["N1", "T001", "W1", "W2", "W3", "W4"]] * 3 + [["T001", "T002", "E1"]] * 1 + [["E1", "T001"]] * 5
        for n, stops in enumerate(runs):
            trips.append({"route_id": "R", "service_id": "S", "trip_id": f"t{n}", "trip_headsign": "x", "direction_id": "0"})
            times += [{"trip_id": f"t{n}", "stop_id": s, "stop_sequence": str(i), "arrival_time": "09:00:00",
                       "departure_time": "09:00:00"} for i, s in enumerate(stops)]
        ids = sorted({s for r in runs for s in r})
        db = os.path.join(_stubs.scratch("draft-town-ways-db-"), "g.sqlite")
        _stubs.gtfs_db(db, {"routes": [{"route_id": "R", "route_short_name": "X31"}], "trips": trips, "stop_times": times,
                            "stops": [{"stop_id": s, "stop_name": s, "stop_lat": str(50 + i), "stop_lon": "0"}
                                      for i, s in enumerate(ids)]})
        ways = dt.gtfs_full_chains(db, ["X31"], ("T00",))["X31"]["ways"]
        named = [[ids[round(p[0] - 50)] for p in w] for w in ways]
        # WAY_STOPS past the last town stop, and a journey that ends in town is no way out
        self.assertEqual(named, [["T001", "W1", "W2", "W3"], ["T001", "T002", "E1"]])


class TheExternalSheetSaysWhatItHasNoSpokeFor(unittest.TestCase):
    """The comparison of 17 Dec 2026: a dashed spoke for a part-week bus, and St Ives' 300 captioned."""

    FACTS = {"9": {"daysFlags": [1, 0, 0, 0, 1, 0, 0]}, "301S": {"daysFlags": [0, 0, 0, 0, 0, 1, 0]},
             "301": {"daysFlags": [1, 1, 1, 1, 1, 0, 0]}, "T": {"daysFlags": [0, 1, 1, 1, 0, 0, 0]}, "odd": {}}

    def test_fewer_than_five_days_is_part_week_and_weekdays_are_not(self):
        self.assertTrue(dt.part_week(["9"], {}, self.FACTS))
        self.assertTrue(dt.part_week(["301S"], {}, self.FACTS))
        self.assertFalse(dt.part_week(["301"], {}, self.FACTS))

    def test_the_days_are_those_of_every_bus_and_variant_on_the_spoke_together(self):
        self.assertFalse(dt.part_week(["9", "T"], {}, self.FACTS))             # Mon, Fri and Tue to Thu
        self.assertFalse(dt.part_week(["301S"], {"301S": ["301"]}, self.FACTS))

    def test_a_bus_with_no_days_given_is_not_claimed_to_be_part_week(self):
        self.assertFalse(dt.part_week(["9", "odd"], {}, self.FACTS))

    def test_a_town_service_and_a_loop_are_captioned_and_an_inward_bus_is_not(self):
        descs = {"300": ["St Ives Town Service", "Mon-Fri"], "7": ["Circular via Houghton", ""],
                 "C2": ["Hatley – St Ives", "Thu"], "B": ["St Ives – Huntingdon", "Daily"]}
        got = dt.local_loops(["300", "7", "C2", "B"], [{"route": "B", "routes": ["B"]}], descs, "St Ives")
        self.assertEqual(got, [{"route": "300", "label": "town service"}, {"route": "7", "label": "circular via Houghton"}])

    def test_a_loop_that_has_a_spoke_needs_no_caption(self):
        got = dt.local_loops(["7"], [{"route": "B", "routes": ["B", "7"]}], {"7": ["Circular via Houghton", ""]}, "St Ives")
        self.assertEqual(got, [])


class ARouteThatNeverLeavesTheTownIsShownWhole(unittest.TestCase):
    """Engine 1.2.22: internalRoads.fitAround.slide (St Ives' 300, 30 December 2026)."""
    A = [52.323, -0.071]
    LL = {"bus": [52.323, -0.071], "own": [52.335, -0.08], "part": [52.33, -0.06], "next": [52.314, -0.09]}
    WHERE = {"bus": ("St Ives", None), "own": ("St Ives", None), "part": ("St Ives East", "St Ives"),
             "next": ("Fenstanton", None)}

    def _namer(self):
        n = dt.PlaceNamer()
        n.naptan = dict(self.WHERE)
        return n

    def _slide(self, intown, full=None):
        chains = {r: {"directions": [{"stops": (full or intown)[r]}]} for r in intown}
        return dt.frame_slide(intown, chains, self.LL, self.A, 1.2, ("0500",), self._namer(), "St Ives")

    def test_a_town_route_is_named_and_only_the_towns_own_stops_are_kept(self):
        got = self._slide({"300": ["bus", "own", "part"], "5A": ["bus", "next"]})
        self.assertEqual(got["routes"], ["300"])
        self.assertEqual(got["keep"], ["bus", "own", "part"])

    def test_a_route_that_leaves_beyond_the_sheet_is_not_a_town_route(self):
        self.assertIsNone(self._slide({"301": ["bus", "own"]}, {"301": ["bus", "own", "next"]}))

    def test_the_hub_is_held_where_it_is_not_the_anchor(self):
        got = self._slide({"300": ["own", "bus"], "1": ["own"]})
        self.assertNotIn("hold", got, "own is 1.5 km out, past the reach")
        got = self._slide({"300": ["part", "bus"], "1": ["part"]})
        self.assertEqual(len(got["hold"]), 4)

    def test_s3_and_the_gate_are_given_it_by_one_function(self):
        s2 = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, s2, True)
        for name, doc in (("routes_intown_atco.json", {"300": ["bus", "own"]}),
                          ("routes_full_atco.json", {"300": {"directions": [{"stops": ["bus", "own"]}]}})):
            with open(os.path.join(s2, name), "w", encoding="utf-8") as fh:
                json.dump(doc, fh)
        rj = dt.frame_config({"anchor": "bus"}, s2, self.LL, self.A, {}, self._namer(), "St Ives", "St Ives", 1.2, ("0500",))
        self.assertEqual(rj["internalRoads"]["fitAround"]["slide"]["routes"], ["300"])


class AParkAndRideHasItsName(unittest.TestCase):
    """Engine 1.2.22: routes.json's namedStops."""

    def test_the_busway_is_dropped_and_two_platforms_are_one_place(self):
        names = {"0500HSTIV071": "The Busway St Ives Park and Ride", "0500HSTIV072": "The Busway St Ives Park and Ride",
                 "0500HSTIV074": "The Busway Station Road"}
        got = dt.park_and_ride_stops({"A": list(names), "B": list(names)}, names, "0500HSTIV025")
        self.assertEqual(got, [{"label": "St Ives Park and Ride", "stops": ["0500HSTIV071", "0500HSTIV072"]}])

    def test_every_spelling_naptan_uses_is_one(self):
        for nm in ("Park & Ride", "P&R", "Arle Court P & R", "Milton Park-and-Ride", "Ballinluig Park + Ride", "Park Ride"):
            self.assertEqual(dt.park_and_ride_stops({"1": ["a"]}, {"a": nm}), [{"label": nm, "stops": ["a"]}], nm)
        for nm in ("Park Road", "The Park", "Pride Park", "Parkside", "P Riley Close", "Riders Way"):
            self.assertEqual(dt.park_and_ride_stops({"1": ["a"]}, {"a": nm}), [], nm)

    def test_one_place_spelt_two_ways_is_named_once(self):
        names = {"a": "Madingley Rd Park-and-Ride", "b": "Madingley Road Park & Ride", "c": "Madingley Road Park & Ride",
                 "d": "Opposite Honiton Road Park & Ride", "e": "Honiton Road P&R"}
        got = dt.park_and_ride_stops({"1": list(names)}, names)
        self.assertEqual(got, [{"label": "Madingley Road Park & Ride", "stops": ["a", "b", "c"]},
                               {"label": "Honiton Road P&R", "stops": ["d", "e"]}])

    def test_the_anchors_own_place_is_named_already(self):
        self.assertEqual(dt.park_and_ride_stops({"1": ["a", "b"]}, {"a": "Sowton P&R", "b": "Sowton P&R"}, "b"), [])


class TheGateCountsTheSheetsFrame(unittest.TestCase):
    """Engine release 3 (buses-data plan item 19): complexity_score.js counts K5 and D5 over
    the internal sheet's frame, and the drafter gives it that frame before S3 exists."""

    def _rj(self, draft=None):
        s2 = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, s2, True)
        for name in ("routes_intown_atco.json", "routes_full_atco.json"):
            with open(os.path.join(s2, name), "w", encoding="utf-8") as fh:
                json.dump({}, fh)
        draft = draft or {"anchor": "A1", "atcoPrefix": "0500", "design": {"keyDrawnOnly": False}}
        return draft, dt.frame_config(draft, s2, {"A1": [52.3, -0.07]}, [52.3, -0.07], {}, None,
                                      "St Ives", "St Ives", 1.2)

    def test_the_frame_carries_the_keys_s3_will_write(self):
        draft, rj = self._rj()
        self.assertEqual((rj["anchor"], rj["atcoPrefix"]), ("A1", "0500"))
        self.assertEqual(rj["internalRoads"]["fitAround"], {"radiusKm": 1.2, "minHalfKm": dt.FRAME_MIN_HALF_KM})
        self.assertEqual(rj["internalRoads"]["fitMargin"], dt.EXIT_ROOM_MM)
        self.assertEqual(rj["design"]["fixedOrientation"], "north")
        self.assertEqual(rj["design"]["sheetQr"], {"mm": 14, "fitUrl": True})
        self.assertEqual(rj["publicSheet"]["release"], dt.ENGINE_RELEASE)
        self.assertTrue(rj["unreviewedDraft"])
        self.assertFalse(rj["design"]["keyDrawnOnly"], "a value already in the draft is somebody's decision")

    def test_the_draft_itself_is_not_changed(self):
        draft, _rj = self._rj()
        self.assertEqual(draft, {"anchor": "A1", "atcoPrefix": "0500", "design": {"keyDrawnOnly": False}})

    def test_s3_and_the_frame_set_the_public_keys_with_one_function(self):
        a, b = dt.public_sheet_keys({}, "St Ives"), self._rj()[1]
        self.assertEqual(a["design"], {k: b["design"][k] for k in a["design"]})
        self.assertEqual(a["publicSheet"], {k: v for k, v in b["publicSheet"].items() if k != "generated"})

    def _main(self):
        with open(dt.__file__, encoding="utf-8") as fh:
            return fh.read().split("\ndef main():", 1)[1]

    def test_the_gate_is_given_the_frame_before_it_can_stop_the_town(self):
        main = self._main()
        self.assertLess(main.index('"--frame", frame_file'), main.index('if band == "RED":'))

    def test_every_sheet_drawn_is_first_checked_against_the_frame_the_gate_counted(self):
        main = self._main()
        stamps = main.count('node("stage.js", "stamps", s4, cwd=town_dir)')
        self.assertGreater(stamps, 0)
        self.assertEqual(main.count('node("stage.js", "stamps", s4, cwd=town_dir)\n        check_frame(s4, complexity)')
                         + main.count('node("stage.js", "stamps", s4, cwd=town_dir)\n    check_frame(s4, complexity)'), stamps)

    def test_a_town_the_gate_could_not_score_is_refused_not_drawn(self):
        """The first cut of the frame clip made every town unscorable (page.js wants
        publicSheet.generated), and the drafter drew them all as if they had passed."""
        main = self._main()
        after = main[main.index('band = complexity.get("band", "UNKNOWN")'):]
        self.assertLess(after.index('if band not in ("GREEN", "AMBER", "RED"):'), after.index("raise SystemExit"))
        self.assertLess(after.index("raise SystemExit"), after.index('if band == "AMBER":'))

    def test_the_frame_carries_the_date_stamps_will_write(self):
        rj = self._rj()[1]
        self.assertRegex(rj["publicSheet"]["generated"], r"^\d{1,2} [A-Z][a-z]+ \d{4}$")

    def test_the_spread_is_chosen_before_s3_is_committed(self):
        main = self._main()
        self.assertLess(main.index('"spread_choice.js"'), main.index('node("stage.js", "commit", "S3", s3'))


class DifferentRoutesSharingARoad(unittest.TestCase):
    """Engine release 4 (buses-data plan item 18): the drafter's half of the shared-road ribbon.

    shared_families.js finds the families; these are the three things the drafter decides
    around it. A family's entry lists each unit's variant members after it, so the gate
    counts their paths inside the ribbon (Newhaven's 12 and N12 with 13X and 14). A tram is
    told from a bus by the feed's route_type, looked up through a joint operator's names
    (Wisbech's 46, "Lynx / Stagecoach East"). And a styled family is not reported as a weak
    bundle, because its members share only part of their routes by design.
    """

    def test_a_family_lists_each_units_variants_and_keeps_the_other_variant_families(self):
        cfg = dt.corridors_with_shared({"12": ["N12"], "301": ["301X"]}, [["12", "13X", "14"]])
        self.assertEqual(cfg["12"], {"routes": ["N12", "13X", "14"], "style": "parallel"})
        self.assertEqual(cfg["301"], ["301X"])
        self.assertEqual(len(cfg), 2)

    def test_no_shared_family_leaves_the_variant_families_as_they_were(self):
        self.assertEqual(dt.corridors_with_shared({"301": ["301X"]}, []), {"301": ["301X"]})

    def test_the_mode_is_read_through_a_joint_operator_and_a_tram_is_a_tram(self):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d, True)
        db = os.path.join(d, "bus.sqlite")
        import sqlite3
        con = sqlite3.connect(db)
        con.executescript("""
            create table agency (agency_id text, agency_name text);
            create table routes (route_id text, agency_id text, route_short_name text, route_long_name text, route_type text);
            insert into agency values ('OP1','Blackpool Transport'), ('OP2','Lynx'), ('OP3','Other'), ('OP4','Coaches');
            insert into routes values ('r1','OP1','Tram','','0'), ('r2','OP1','1','','3'), ('r3','OP2','46','','3'),
                                      ('r4','OP3','46','','200'), ('r5','OP4','X9','','3'), ('r6','OP3','X9','','200');
        """)
        con.commit(); con.close()
        modes = dt.route_modes(db, [{"route": "Tram", "operator": "Blackpool Transport"},
                                    {"route": "1", "operator": "Blackpool Transport"},
                                    {"route": "46", "operator": "Lynx / Stagecoach East"},
                                    {"route": "X9", "operator": "Somebody Else"}])
        self.assertEqual(modes, {"Tram": "0", "1": "3", "46": "3", "X9": None})

    def test_a_styled_family_is_not_reported_as_a_weak_bundle(self):
        report = {"sharedMin": 0.6, "families": [
            {"lead": "610", "members": [{"route": "45", "sharedFraction": 0.2, "weakestAgainst": "610"}],
             "weakMembers": ["45"]}]}
        self.assertEqual(len(dt.weak_family_rows(report)), 1)
        self.assertEqual(dt.weak_family_rows(report, {"610"}), [])


class RungNought(unittest.TestCase):
    """The record says what rung 0 did (R2 N56): 378 builds said "auto-applied" and none left a route off."""

    def rung_0(self, code, writes=None, err=""):
        s2 = _stubs.scratch("rung-0-")
        cfg = os.path.join(s2, "match_cfg.json")
        _stubs.write_json(cfg, {"skipRoutes": ["9"]})

        def run(cmd, **kw):
            if writes:
                _stubs.write_json(cfg, {"skipRoutes": writes})
            return types.SimpleNamespace(returncode=code, stdout="report\n", stderr=err)
        saved, dt.subprocess.run = dt.subprocess.run, run
        try:
            return dt.rung_0(s2)
        finally:
            dt.subprocess.run = saved

    def test_a_failure_is_a_failure_and_says_why(self):
        self.assertEqual(self.rung_0(1, err="curate_services: --apply needs match_cfg.json\n"),
                         ("curate_services: --apply needs match_cfg.json", []))

    def test_only_a_route_it_newly_left_off_counts_as_applied(self):
        self.assertEqual(self.rung_0(0, writes=["9", "S1"]), ("", ["S1"]))
        self.assertEqual(self.rung_0(0), ("", []))


if __name__ == "__main__":
    unittest.main()
