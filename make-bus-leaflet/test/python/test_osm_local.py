"""osm_local.py and osm_index.py -- answering Overpass from a file, and refusing to guess.

WHY (buses-data plan T3a, 30 Nov 2026). The drafter's OpenStreetMap questions are
now answered from an index of one England extract, so a build depends on no public
Overpass host. The danger in that move is the one overpass_fetch.py was written
about: an answer that LOOKS like a town with no river. So most of what is pinned
here is either (a) a piece of Overpass's own semantics the drafter's output depends
on -- which ways a box selects, the order `out tags 60` truncates, what a `center`
is -- or (b) a refusal: a question the index cannot answer truthfully must raise,
never come back empty.

The fixture index is built with osm_index.py's own create_schema / node_row /
way_row / insert, so a fixture cannot disagree with the real builder about the
layout; pyosmium is never imported. Nothing here reaches the network: the
overpass_fetch cases replace `urlopen` with one that fails the test if it is called.
"""
import array
import io
import os
import sqlite3
import unittest
import urllib.request

import _engine
import _stubs

oi = _engine.load("osm_index")
ol = _engine.load("osm_local")
of = _engine.load("overpass_fetch")
dt = _engine.load("draft_town")

BASE = "2026-11-28T21:20:38Z"


def e7(v):
    return int(round(v * 1e7))


def make_index(nodes=(), ways=(), keys=oi.KEYS):
    """nodes: (id, lat, lon, tags); ways: (id, tags, [(node_id, lat, lon), ...])."""
    path = os.path.join(_stubs.scratch("osm-local-"), "index.sqlite")
    con = sqlite3.connect(path)
    oi.create_schema(con)
    nrows = [oi.node_row(i, e7(la), e7(lo), t) for i, la, lo, t in nodes]
    wrows = []
    for i, t, pts in ways:
        ids = array.array("q", [p[0] for p in pts])
        xy = array.array("i")
        for _n, la, lo in pts:
            xy.append(e7(la)); xy.append(e7(lo))
        wrows.append(oi.way_row(i, t, ids, xy))
    oi.insert(con, nrows, wrows)
    import json
    oi.write_meta(con, {"osm_base": BASE, "keys": json.dumps(list(keys)), "source": "fixture.osm.pbf"})
    con.close()
    return path


def ask(path, q, **kw):
    return ol.fetch(q, path, log=io.StringIO(), **kw)


BOX = "52.0,0.0,52.1,0.2"            # s,w,n,e


class WhatABoxSelects(unittest.TestCase):

    def setUp(self):
        self.db = make_index(
            nodes=[(10, 52.05, 0.10, {"amenity": "pub", "name": "Inside"}),
                   (11, 52.10, 0.20, {"amenity": "pub", "name": "On the corner"}),
                   (12, 52.20, 0.10, {"amenity": "pub", "name": "Outside"})],
            ways=[(100, {"highway": "primary"}, [(1, 51.9, 0.1), (2, 52.2, 0.1)]),     # crosses, no node inside
                  (101, {"highway": "primary"}, [(3, 52.15, -0.1), (4, 52.15, 0.3)]),   # passes north of it
                  (102, {"highway": "primary"}, [(5, 51.95, 0.25), (6, 52.15, 0.25),    # bbox overlaps,
                                                 (7, 52.15, 0.21)]),                     # segments do not
                  (103, {"highway": "primary"}, [(8, 52.05, 0.05), (9, 52.06, 0.06)])])

    def test_a_node_inside_or_on_the_edge_is_in_and_one_outside_is_not(self):
        d = ask(self.db, f'[out:json];node["amenity"="pub"]({BOX});out;')
        self.assertEqual([e["id"] for e in d["elements"]], [10, 11])

    def test_the_box_is_rounded_to_overpasss_grid_before_it_is_compared(self):
        # Wroughton, 30 Nov 2026: a box edge of 51.46570013 and a node at 51.4657001.
        # Overpass rounds the edge to 1e-7 first, and returned the node's way.
        d = ask(self.db, '[out:json];node["amenity"="pub"](52.05000003,0.0,52.1,0.2);out ids;')
        self.assertEqual([e["id"] for e in d["elements"]], [10, 11])

    def test_a_way_that_only_crosses_the_box_is_in(self):
        # Overpass selects a way by its SEGMENTS: the 100 has no node in the box and
        # is the road through it. A node-only test drops every through road.
        d = ask(self.db, f'[out:json];way["highway"]({BOX});out ids;')
        self.assertIn(100, [e["id"] for e in d["elements"]])

    def test_a_way_whose_bounds_overlap_but_whose_line_misses_is_out(self):
        d = ask(self.db, f'[out:json];way["highway"]({BOX});out ids;')
        self.assertEqual([e["id"] for e in d["elements"]], [100, 103])


class WhatAnAnswerLooksLike(unittest.TestCase):

    def setUp(self):
        self.db = make_index(
            nodes=[(7, 52.05, 0.1, {"shop": "supermarket", "name": "Co-op"})],
            ways=[(30, {"leisure": "park", "name": "Rec"}, [(1, 52.02, 0.02), (2, 52.04, 0.08), (3, 52.02, 0.02)]),
                  (20, {"leisure": "park"}, [(4, 52.06, 0.12), (5, 52.07, 0.13)])])

    def test_the_envelope_carries_the_data_date_and_the_question(self):
        q = f'[out:json];way["leisure"]({BOX});out ids;'
        d = ask(self.db, q)
        self.assertEqual(d["osm3s"]["timestamp_osm_base"], BASE)
        self.assertEqual(d["query"], q)

    def test_nodes_come_before_ways_and_each_in_id_order(self):
        d = ask(self.db, f'[out:json];(way["leisure"]({BOX});node["shop"]({BOX}););out ids;')
        self.assertEqual([(e["type"], e["id"]) for e in d["elements"]],
                         [("node", 7), ("way", 20), ("way", 30)])

    def test_a_limit_keeps_the_first_n_of_that_order(self):
        # bootstrap_town.py ranks candidate features from `out tags 60`, so WHICH
        # sixty is part of the answer.
        d = ask(self.db, f'[out:json];(way["leisure"]({BOX});node["shop"]({BOX}););out tags 2;')
        self.assertEqual([e["id"] for e in d["elements"]], [7, 20])

    def test_a_way_centre_is_the_centre_of_its_bounds(self):
        d = ask(self.db, f'[out:json];way["name"="Rec"]["leisure"]({BOX});out center tags;')
        self.assertEqual(d["elements"][0]["center"], {"lat": 52.03, "lon": 0.05})
        self.assertNotIn("nodes", d["elements"][0])

    def test_a_centre_is_rounded_as_overpass_rounds_it(self):
        # Two real ways near Babraham: bounds from the England index, and the centre
        # Overpass printed for each on 29 Nov 2026. Halving the integers gets the
        # seventh decimal wrong on both, in opposite directions.
        for (s, n, w, e), want in (((521161724, 521195599, 2245259, 2291441), {"lat": 52.1178662, "lon": 0.226835}),
                                   ((521248571, 521251023, 1774749, 1778620), {"lat": 52.1249797, "lon": 0.1776684})):
            self.assertEqual(ol._centre(s, n, w, e), want)

    def test_a_node_keeps_its_coordinates_under_out_center_tags(self):
        # As a saved Overpass answer for Babraham shows: `center` gives a node lat/lon.
        d = ask(self.db, f'[out:json];node["shop"]({BOX});out center tags;')
        self.assertEqual((d["elements"][0]["lat"], d["elements"][0]["lon"]), (52.05, 0.1))

    def test_out_tags_alone_gives_no_coordinates(self):
        d = ask(self.db, f'[out:json];node["shop"]({BOX});out tags;')
        self.assertNotIn("lat", d["elements"][0])
        self.assertEqual(d["elements"][0]["tags"]["name"], "Co-op")

    def test_out_geom_gives_bounds_nodes_and_geometry_in_step(self):
        d = ask(self.db, f'[out:json];way["leisure"]({BOX});out geom;')
        rec = [e for e in d["elements"] if e["id"] == 30][0]
        self.assertEqual(rec["nodes"], [1, 2, 3])
        self.assertEqual(rec["geometry"][1], {"lat": 52.04, "lon": 0.08})
        self.assertEqual(rec["bounds"], {"minlat": 52.02, "minlon": 0.02, "maxlat": 52.04, "maxlon": 0.08})


class TheFilters(unittest.TestCase):

    def setUp(self):
        self.db = make_index(ways=[
            (1, {"railway": "rail"}, [(1, 52.05, 0.05), (2, 52.05, 0.06)]),
            (2, {"railway": "rail", "service": "siding"}, [(3, 52.05, 0.07), (4, 52.05, 0.08)]),
            (3, {"highway": "trunk", "ref": "A14"}, [(5, 52.06, 0.05), (6, 52.06, 0.06)]),
            (4, {"highway": "primary"}, [(7, 52.07, 0.05), (8, 52.07, 0.06)]),
            (5, {"highway": "residential"}, [(9, 52.08, 0.05), (10, 52.08, 0.06)])])

    def ids(self, sel):
        return [e["id"] for e in ask(self.db, f"[out:json];{sel};out ids;")["elements"]]

    def test_absence(self):
        self.assertEqual(self.ids(f'way["railway"="rail"][!"service"]({BOX})'), [1])

    def test_existence(self):
        self.assertEqual(self.ids(f'way["highway"~"^(trunk|primary)$"]["ref"]({BOX})'), [3])

    def test_a_regex_is_a_search_unless_anchored(self):
        self.assertEqual(self.ids(f'way["highway"~"^(trunk|primary)$"]({BOX})'), [3, 4])
        self.assertEqual(self.ids(f'way["highway"~"ary"]({BOX})'), [4])

    def test_not_equal_and_bare_keys(self):
        self.assertEqual(self.ids(f'way[highway][highway!=residential]({BOX})'), [3, 4])

    def test_ids_alongside_a_selector_as_keepWays_asks(self):
        q = f'[out:json];(way["railway"="rail"][!"service"]({BOX});way(id:2););out ids;'
        self.assertEqual([e["id"] for e in ask(self.db, q)["elements"]], [1, 2])


class ItRefusesWhatItCannotAnswer(unittest.TestCase):

    def setUp(self):
        self.db = make_index(ways=[(1, {"highway": "primary"}, [(1, 52.05, 0.05), (2, 52.05, 0.06)])])

    def test_a_key_the_index_never_kept_is_refused_not_answered_empty(self):
        with self.assertRaises(ol.LocalQueryUnsupported):
            ask(self.db, f'[out:json];way["building"="yes"]({BOX});out ids;')

    def test_a_selector_on_absence_alone_is_refused(self):
        with self.assertRaises(ol.LocalQueryUnsupported):
            ask(self.db, f'[out:json];way[!"service"]({BOX});out ids;')

    def test_an_id_the_index_does_not_hold_is_refused(self):
        with self.assertRaises(ol.LocalQueryUnsupported):
            ask(self.db, '[out:json];way(id:999);out ids;')

    def test_recursion_and_relations_are_refused(self):
        for q in (f'[out:json];way["highway"]({BOX});>;out;',
                  f'[out:json];relation["route"="bus"]({BOX});out;',
                  f'[out:xml];way["highway"]({BOX});out;',
                  f'[out:json];way["highway"]({BOX});out meta;'):
            with self.assertRaises(ol.LocalQueryUnsupported, msg=q):
                ask(self.db, q)

    def test_an_index_older_than_asked_for_is_refused(self):
        with self.assertRaises(ol.LocalQueryUnsupported):
            ask(self.db, f'[out:json];way["highway"]({BOX});out ids;', not_before="2026-11-29T00:00:00Z")

    def test_a_missing_index_is_an_error_not_an_empty_answer(self):
        with self.assertRaises(ol.LocalIndexError):
            ol.fetch('[out:json];way["highway"](1,2,3,4);out;', os.path.join(_stubs.scratch("osm-none-"), "x.sqlite"))


class TheDraftersOwnQuestionsAreAnswered(unittest.TestCase):
    """Every query string the drafter really sends parses and is answered, so a change
    to one of them that steps outside the subset fails here and not mid-build."""

    def setUp(self):
        self.db = make_index(
            nodes=[(1, 52.05, 0.05, {"highway": "bus_stop"}), (2, 52.05, 0.06, {"amenity": "pub"})],
            ways=[(10, {"waterway": "river", "name": "River Cam"}, [(1, 52.05, 0.05), (2, 52.06, 0.06)]),
                  (11, {"railway": "rail"}, [(3, 52.05, 0.07), (4, 52.06, 0.07)]),
                  (12, {"highway": "primary", "ref": "A10"}, [(5, 52.07, 0.05), (6, 52.07, 0.06)])])
        self.bbox = {"s": 52.0, "w": 0.0, "n": 52.1, "e": 0.2}

    def test_the_landmark_question(self):
        d = ask(self.db, dt.pois_query(self.bbox))
        self.assertEqual([e["id"] for e in d["elements"]], [1, 2])

    def test_the_feature_questions(self):
        for feat, want in (({"type": "river", "label": "River Cam"}, [10]),
                           ({"type": "railway", "label": "Railway"}, [11]),
                           ({"type": "railway", "label": "Railway", "keepWays": [12]}, [11, 12]),
                           ({"type": "road", "label": "A10"}, [12])):
            d = ask(self.db, dt.feature_query(self.bbox, feat))
            self.assertEqual([e["id"] for e in d["elements"]], want, feat)

    def test_the_road_graph_question_pull_roads_sends(self):
        hw = ('^(motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|'
              'tertiary|tertiary_link|unclassified|residential|living_street|busway|bus_guideway|service)$')
        q = f'[out:json][timeout:90];way["highway"~"{hw}"](52.0,0.0,52.1,0.2);out geom;'
        self.assertEqual([e["id"] for e in ask(self.db, q)["elements"]], [12])

    def test_bootstraps_candidate_feature_question(self):
        bt = _engine.load("bootstrap_town")
        seen = {}
        real = bt.overpass_fetch.fetch
        bt.overpass_fetch.fetch = lambda q, **kw: seen.setdefault("q", q) and ask(self.db, q)
        try:
            ranked, reached = bt.overpass_features(self.bbox)
        finally:
            bt.overpass_fetch.fetch = real
        self.assertTrue(reached)
        self.assertEqual({f["label"] for f in ranked}, {"River Cam", "Railway", "A10"})


class OverpassFetchGoesLocalAndStaysOffline(unittest.TestCase):

    def setUp(self):
        self.db = make_index(ways=[(1, {"highway": "primary"}, [(1, 52.05, 0.05), (2, 52.05, 0.06)])])
        self.real_urlopen = urllib.request.urlopen

        def no_network(*a, **k):
            raise AssertionError("the network was asked")
        urllib.request.urlopen = no_network

    def tearDown(self):
        urllib.request.urlopen = self.real_urlopen
        urllib.request.install_opener(None)
        of.use_local(None)
        of._OFFLINE = False

    def test_a_local_index_answers_and_no_host_is_tried(self):
        of.use_local(self.db)
        d = of.fetch(f'[out:json];way["highway"]({BOX});out ids;', log=io.StringIO())
        self.assertEqual([e["id"] for e in d["elements"]], [1])
        self.assertEqual(of.main_host_base(), BASE)

    def test_a_refusal_from_the_index_is_not_an_unreachable_host(self):
        # bootstrap_town catches OverpassUnreachable and carries on with no features;
        # a question the index cannot answer must not be caught there.
        of.use_local(self.db)
        with self.assertRaises(of.osm_local.LocalQueryUnsupported) as cm:
            of.fetch(f'[out:json];way["building"]({BOX});out ids;', log=io.StringIO())
        self.assertNotIsInstance(cm.exception, of.OverpassUnreachable)

    def test_offline_with_no_index_refuses_and_is_not_an_unreachable_host(self):
        of.forbid_network()
        with self.assertRaises(of.OfflineRefused) as cm:
            of.fetch(f'[out:json];way["highway"]({BOX});out ids;', log=io.StringIO())
        self.assertNotIsInstance(cm.exception, of.OverpassUnreachable)

    def test_offline_refuses_any_other_request_the_process_makes(self):
        # The real urlopen, through the installed opener. The address is the local
        # discard port, so a guard that fails sends nothing to anybody's server and the
        # case fails on a refused connection rather than OfflineRefused.
        urllib.request.urlopen = self.real_urlopen
        of.forbid_network()
        for url in ("https://127.0.0.1:9/reverse", "http://127.0.0.1:9/search"):
            with self.assertRaises(of.OfflineRefused, msg=url):
                urllib.request.urlopen(url, timeout=5)


if __name__ == "__main__":
    unittest.main()
