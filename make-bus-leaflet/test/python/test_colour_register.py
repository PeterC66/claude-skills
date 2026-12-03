"""colour_register.py -- a drafted town's route colours, kept from one build to the next (plan C15 item 2).

What is asserted is Peter's rules of 3 December 2026, one case each:

1. THE PALETTE is twelve colours, none repeated, its closest pair at least 14 CIEDE2000 apart.
2. A ROUTE KEEPS ITS COLOUR for as long as it runs, whatever else is added or withdrawn.
3. A NEW ROUTE takes the free colour most distinct from the routes sharing its roads; a route
   sharing roads with none takes the first free colour in palette order; on a sheet with water
   the colour closest to it is not offered.
4. A WITHDRAWN ROUTE'S COLOUR is held back, not reused, until HOLD_DAYS have passed, unless the
   town needs it, and then the one held longest goes first.
5. NO REPEATS: more lines than colours, or a register giving two drawn routes one colour, refuses.
6. A RECOLOURING is a person's edit to the register, which is honoured; changed_colours() tells
   the gate which published changes the register explains and which it does not.
"""
import datetime as dt
import itertools
import unittest

import _engine

C = _engine.load("colour_register")
D0 = dt.date(2026, 12, 3)


class Palette(unittest.TestCase):
    def test_twelve_distinct_colours_well_apart(self):
        self.assertEqual(len(C.PALETTE), 12)
        self.assertEqual(len(set(C.PALETTE)), 12)
        worst = min(C.de2000(a, b) for a, b in itertools.combinations(C.PALETTE, 2))
        self.assertGreaterEqual(worst, 14)

    def test_de2000_is_a_distance(self):
        self.assertAlmostEqual(C.de2000("#FFFFFF", "#000000"), 100.0, places=1)
        self.assertEqual(C.de2000("#4477AA", "#4477AA"), 0)
        self.assertAlmostEqual(C.de2000("#4477AA", "#EE6677"), C.de2000("#EE6677", "#4477AA"), places=9)


class Assign(unittest.TestCase):
    def test_a_first_build_reads_like_the_hand_maps(self):
        pal, e, _ = C.assign(None, ["1", "2", "3"], {}, D0)
        self.assertEqual(pal, {"1": "#4477AA", "2": "#EE6677", "3": "#228833"})
        self.assertEqual(e["routes"]["2"], {"colour": "#EE6677", "since": "2026-12-03"})

    def test_a_route_keeps_its_colour_when_another_is_added_before_it(self):
        _, e, _ = C.assign(None, ["1", "2", "3"], {}, D0)
        pal, _, _ = C.assign(e, ["0", "1", "2", "3"], {}, D0)
        self.assertEqual([pal[r] for r in "123"], ["#4477AA", "#EE6677", "#228833"])
        self.assertNotIn(pal["0"], {"#4477AA", "#EE6677", "#228833"})

    def test_a_new_route_is_most_distinct_from_the_routes_beside_it(self):
        _, e, _ = C.assign(None, ["1"], {}, D0)
        pal, _, notes = C.assign(e, ["1", "2"], {"2": {"1"}}, D0)
        best = max((c for c in C.PALETTE if c != pal["1"]), key=lambda c: C.de2000(c, pal["1"]))
        self.assertEqual(pal["2"], best)
        self.assertIn("most distinct from 1", notes[-1])

    def test_water_keeps_the_cyan_off_the_sheet(self):
        lanes = [str(i) for i in range(11)]
        dry, _, _ = C.assign(None, lanes, {}, D0)
        wet, _, _ = C.assign(None, lanes, {}, D0, water=True)
        self.assertIn("#66CCEE", dry.values())
        self.assertNotIn("#66CCEE", wet.values())

    def test_a_withdrawn_colour_is_held_back_then_freed(self):
        _, e, _ = C.assign(None, ["1", "2"], {}, D0)
        _, e2, notes = C.assign(e, ["2"], {}, D0)
        self.assertIn("#4477AA", e2["heldBack"])
        self.assertIn("held back until", notes[0])
        pal, _, _ = C.assign(e2, ["2", "3"], {}, D0 + dt.timedelta(days=10))
        self.assertNotEqual(pal["3"], "#4477AA")
        pal, e4, _ = C.assign(e2, ["2", "3"], {}, D0 + dt.timedelta(days=C.HOLD_DAYS))
        self.assertEqual(pal["3"], "#4477AA")
        self.assertEqual(e4["heldBack"], {})

    def test_a_held_colour_is_released_early_when_the_town_needs_it(self):
        _, e, _ = C.assign(None, [str(i) for i in range(12)], {}, D0)
        _, e2, _ = C.assign(e, [str(i) for i in range(1, 12)], {}, D0)
        pal, _, notes = C.assign(e2, [str(i) for i in range(1, 13)], {}, D0)
        self.assertEqual(pal["12"], "#4477AA")
        self.assertTrue(any("released early" in n for n in notes))


class NoRepeats(unittest.TestCase):
    def test_more_lines_than_colours_is_refused(self):
        with self.assertRaises(C.TooManyRoutes):
            C.assign(None, [str(i) for i in range(13)], {}, D0)

    def test_a_register_repeating_a_colour_is_refused(self):
        reg = {"routes": {"1": {"colour": "#4477AA"}, "2": {"colour": "#4477aa"}}}
        with self.assertRaises(C.TooManyRoutes):
            C.assign(reg, ["1", "2"], {}, D0)


class Recolouring(unittest.TestCase):
    def test_an_edited_colour_is_drawn(self):
        _, e, _ = C.assign(None, ["1", "2"], {}, D0)
        e["routes"]["1"]["colour"] = "#332288"
        pal, _, _ = C.assign(e, ["1", "2"], {}, D0)
        self.assertEqual(pal["1"], "#332288")

    def test_the_gate_question(self):
        pub = {"1": "#4477AA", "2": "#EE6677", "3": "#228833"}
        now = {"1": "#332288", "2": "#CCBB44", "3": "#228833"}
        reg = {"routes": {"1": {"colour": "#332288"}, "2": {"colour": "#EE6677"}, "3": {"colour": "#228833"}}}
        edited, unexplained = C.changed_colours(pub, now, reg)
        self.assertEqual(edited, [("1", "#4477AA", "#332288")])
        self.assertEqual(unexplained, [("2", "#EE6677", "#CCBB44")])
        self.assertEqual(C.changed_colours(pub, now, None)[1], [("1", "#4477AA", "#332288"),
                                                                ("2", "#EE6677", "#CCBB44")])
        self.assertEqual(C.changed_colours(None, now, reg), ([], []))


if __name__ == "__main__":
    unittest.main()
