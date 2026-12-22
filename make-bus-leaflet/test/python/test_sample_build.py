"""sample_build.py -- the one driver for a sample or the national run: run, classify, judge.

`run` calls draft_town.py, which the end-to-end proof in buses-data covers (the fifth sample
reproduced from one national database); these cases cover what the driver itself decides:

1. CLASSIFY READS THE LOG'S OWN WORDS: a centre refusal, the census, RED, a T6 FAIL or BLIND
   (T6) against a sanity HARD alone (sanity), a drawn pair (S5), anything else (other).
2. THE SHEETS ARE HASHED FROM THE NEWEST S4 RUN, so a judgement can be tied to the bytes judged.
3. JUDGE CARRIES A JUDGEMENT ONLY WHEN NOTHING CHANGED -- outcome, kept routes, check lines and
   both sheets' bytes -- and lists every other place TO JUDGE, exiting 1.
"""
import io
import json
import os
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout

import _engine

sb = _engine.load("sample_build")

SAMPLE = ("code,name,district,lat,lon,built,routes_0.6km,routes_1.0km,routes_1.6km,routes_1.0km_list,seed\n"
          "E1,Drawn (Somewhere),Somewhere,52,0,,2,2,2,1 (10/wk); 2 (5/wk),1\n"
          "E2,Census,Somewhere,52,0,,3,3,3,1 (10/wk); 2 (5/wk); 3 (1/wk),1\n"
          "E3,Faulty,Somewhere,52,0,,6,6,6,1 (1/wk),1\n"
          "E4,Saner,Somewhere,52,0,,2,2,2,1 (1/wk),1\n"
          "E5,Refused,Somewhere,52,0,,2,2,2,1 (1/wk),1\n")


class Base(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.sample = os.path.join(self.root, "sample.csv")
        with open(self.sample, "w", encoding="utf-8") as fh:
            fh.write(SAMPLE)
        os.makedirs(os.path.join(self.root, "logs"))
        self.runs = {"_run": {"engineCommit": "abc"}}
        self.place("Drawn (Somewhere)", "Drawn", 0, "T6: silent faults: PASS\n", sheets=True, kept=["1", "2"])
        self.place("Census", "Census", 1, "REFUSED (services census) -- see x\n")
        self.place("Faulty", "Faulty", 1, "T6: silent faults: FAIL (edge)\nREFUSED (T6 checks) -- see x\n", sheets=True)
        self.place("Saner", "Saner", 1, "T6: silent faults: PASS\nT6: sanity HARD a stop\nREFUSED (T6 checks) -- see x\n")
        self.runs["Refused"] = {"town": "Refused", "exit": None, "seconds": 0, "refusedAtCentre": True,
                                "centre": {"source": "refused", "why": "elsewhere"}, "tail": ""}
        self.write_runs()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def write_runs(self):
        with open(os.path.join(self.root, "runs.json"), "w", encoding="utf-8") as fh:
            json.dump(self.runs, fh)

    def place(self, name, town, code, log, sheets=False, kept=None):
        with open(os.path.join(self.root, "logs", town + ".log"), "w", encoding="utf-8") as fh:
            fh.write(log)
        self.runs[name] = {"town": town, "exit": code, "seconds": 5, "centre": {"source": "ons"}, "tail": log}
        t = os.path.join(self.root, "Areas", town)
        if sheets:
            for run in ("v1.0_2026-11-30_0900", "v1.1_2026-11-30_1000"):
                d = os.path.join(t, "S4-generate", run)
                os.makedirs(d)
                for s in ("internal.svg", "external.svg"):
                    with open(os.path.join(d, s), "w") as fh:
                        fh.write(f"<svg>{run}{s}</svg>")
            os.makedirs(os.path.join(t, "_latest"))
            open(os.path.join(t, "_latest", "external.jpg"), "w").close()
        if kept is not None:
            d = os.path.join(t, "S1-services", "v1")
            os.makedirs(d)
            with open(os.path.join(d, "routes.draft.json"), "w") as fh:
                json.dump({"routeOrder": kept}, fh)

    def classify(self, out="outcomes.json"):
        p = os.path.join(self.root, out)
        with redirect_stdout(io.StringIO()):
            sb.main(["classify", "--sample", self.sample, "--root", self.root, "--out", p])
        with open(p, encoding="utf-8") as fh:
            return p, json.load(fh)

    def judge(self, outcomes, verdicts, prev):
        vp = os.path.join(self.root, "verdicts.json")
        with open(vp, "w", encoding="utf-8") as fh:
            json.dump(verdicts, fh)
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = sb.main(["judge", "--outcomes", outcomes, "--verdicts", vp, "--prev-outcomes", prev])
        return code, buf.getvalue()


class TestClassify(Base):
    def test_each_outcome_is_read_from_the_log(self):
        _, o = self.classify()
        self.assertEqual({k: v["kind"] for k, v in o.items()},
                         {"Drawn (Somewhere)": "S5", "Census": "census", "Faulty": "T6", "Saner": "sanity",
                          "Refused": "centre"})
        self.assertEqual(o["Drawn (Somewhere)"]["kept"], ["1", "2"])
        self.assertEqual(o["Census"]["missing"], ["1", "2", "3"])
        self.assertEqual(o["Faulty"]["band"], "6+")

    def test_a_deliberate_refusal_is_not_a_crash(self):
        """R2 N58: these were `other`, "the build failed", and busmaps tried the town again every run."""
        for said, kind in (("no services left to draw", "services"), ("road box too big", "roadbox"),
                           ("one number, two buses", "numbers")):
            self.place("Saner", "Saner", 1, f"REFUSED ({said}) -- see x\n")
            _, o = self.classify()
            self.assertEqual(o["Saner"]["kind"], kind)
            self.assertNotIn("(", sb.stopped_by(kind))          # it has words of its own
        self.place("Saner", "Saner", 1, "Traceback (most recent call last):\n")
        self.assertEqual(self.classify()[1]["Saner"]["kind"], "other")

    def test_a_colour_refusal_and_the_colours_drawn_are_read(self):
        # plan C15: "REFUSED (colours)" is its own kind, and the newest S3's palette and register
        # entry ride on the outcome for the gate and for busmaps' state.
        self.place("Saner", "Saner", 1, "REFUSED (colours) -- see x\n")
        d = os.path.join(self.root, "Areas", "Drawn", "S3-config", "v1.0_2026-11-30_0900")
        os.makedirs(d)
        with open(os.path.join(d, "routes.json"), "w", encoding="utf-8") as fh:
            json.dump({"palette": {"1": "#4477AA", "2": "#EE6677"}}, fh)
        with open(os.path.join(d, "colours.json"), "w", encoding="utf-8") as fh:
            json.dump({"palette": "busmaps-12", "routes": {"1": {"colour": "#4477AA"}}}, fh)
        _, o = self.classify()
        self.assertEqual(o["Saner"]["kind"], "colours")
        self.assertEqual(o["Drawn (Somewhere)"]["colours"], {"1": "#4477AA", "2": "#EE6677"})
        self.assertEqual(o["Drawn (Somewhere)"]["register"]["routes"]["1"]["colour"], "#4477AA")
        self.assertEqual((o["Census"]["colours"], o["Census"]["register"]), ({}, None))

    def test_a_refusal_carries_the_reasons_its_draft_review_gives(self):
        # busmaps issue 1: the log names only the check; the reason is in DRAFT-REVIEW.md.
        self.place("Saner", "Saner", 1, "REFUSED (colours) -- see x\n")
        for t in ("Saner", "Census"):
            os.makedirs(os.path.join(self.root, "Areas", t), exist_ok=True)
        with open(os.path.join(self.root, "Areas", "Saner", "DRAFT-REVIEW.md"), "w", encoding="utf-8") as fh:
            fh.write("# DRAFT REVIEW -- Saner\n\n> **REFUSED at S3 (colours).** Nothing was drawn.\n\n"
                     "- 13 lines to draw and 12 colours in the palette\n")
        with open(os.path.join(self.root, "Areas", "Census", "DRAFT-REVIEW.md"), "w", encoding="utf-8") as fh:
            fh.write("# DRAFT REVIEW -- Census\n\n- an ordinary review point, not a refusal\n")
        _, o = self.classify()
        self.assertEqual(o["Saner"]["refused"], ["13 lines to draw and 12 colours in the palette"])
        self.assertEqual((o["Census"]["refused"], o["Drawn (Somewhere)"]["refused"]), ([], []))

    def test_the_sheets_are_hashed_from_the_newest_s4_run(self):
        _, o = self.classify()
        import hashlib
        want = hashlib.sha256(b"<svg>v1.1_2026-11-30_1000external.svg</svg>").hexdigest()
        self.assertEqual(o["Drawn (Somewhere)"]["sheets"]["external.svg"], want)

    def test_only_the_build_date_stamps_are_masked(self):
        a = "<text>build 1.0 · 30 Nov 2026</text><text>(from November 2026)</text><text>Valid from November 2026</text>"
        b = "<text>build 1.0 · 1 Dec 2026</text><text>(from December 2026)</text><text>Valid from December 2026</text>"
        self.assertEqual(sb.mask_dates(a), sb.mask_dates(b))
        self.assertNotEqual(sb.mask_dates(a), sb.mask_dates(a.replace("build 1.0", "build 1.1")))
        self.assertNotEqual(sb.mask_dates("<text>Mon-Sat until 30 Nov 2026</text>"),
                            sb.mask_dates("<text>Mon-Sat until 1 Dec 2026</text>"))


class TestJudge(Base):
    def verdicts(self, o):
        v = json.loads(json.dumps(o))
        v["Drawn (Somewhere)"].update(verdict="usable", why="")
        v["Faulty"].update(refusalJudged="real", why="edge")
        return v

    def test_an_unchanged_sample_carries_every_judgement(self):
        p, o = self.classify()
        code, out = self.judge(p, self.verdicts(o), p)
        self.assertEqual(code, 0, out)
        self.assertIn("5 of 5 judgements carried; 0 to judge", out)
        self.assertIn("usable  1 (100%)", out)

    def test_a_changed_sheet_is_left_to_judge(self):
        prev, o = self.classify("prev.json")
        v = self.verdicts(o)
        svg = os.path.join(self.root, "Areas", "Drawn", "S4-generate", "v1.1_2026-11-30_1000", "internal.svg")
        with open(svg, "w") as fh:
            fh.write("<svg>moved</svg>")
        p, _ = self.classify()
        code, out = self.judge(p, v, prev)
        self.assertEqual(code, 1)
        self.assertIn("TO JUDGE Drawn (Somewhere): sheets: internal.svg differ", out)

    def test_a_refused_pair_whose_sheets_changed_is_left_to_judge(self):
        prev, o = self.classify("prev.json")
        v = self.verdicts(o)
        svg = os.path.join(self.root, "Areas", "Faulty", "S4-generate", "v1.1_2026-11-30_1000", "external.svg")
        with open(svg, "w") as fh:
            fh.write("<svg>moved</svg>")
        p, _ = self.classify()
        code, out = self.judge(p, v, prev)
        self.assertEqual(code, 1)
        self.assertIn("TO JUDGE Faulty: sheets: external.svg differ", out)

    def test_a_changed_outcome_is_left_to_judge(self):
        prev, o = self.classify("prev.json")
        v = self.verdicts(o)
        v["Census"]["kind"] = "S5"
        code, out = self.judge(prev, v, prev)
        self.assertEqual(code, 1)
        self.assertIn("TO JUDGE Census: kind: 'S5' -> 'census'", out)


class Inputs(unittest.TestCase):
    """C5: a run names its data, read from each input's own record, or refuses."""

    def setUp(self):
        import sqlite3
        import subprocess
        self.tmp = tempfile.mkdtemp()
        j = lambda *p: os.path.join(self.tmp, *p)
        for d in ("bods", "naptan", "ons", "osm", "engine", "root"):
            os.makedirs(j(d))
        self.db, self.naptan, self.ipn, self.osm = (j("bods", "bus.sqlite"), j("naptan", "naptan.sqlite"),
                                                    j("ons", "IPN_GB_2024.csv"), j("osm", "x.osm.sqlite"))
        for f in (self.db, self.naptan):
            open(f, "w").close()
        with open(self.ipn, "wb") as fh:
            fh.write(b"name\nHere\n")
        self.write(j("bods", "feed_info.json"), {"built": "2026-12-01 12:28", "feed_info": {"feed_version": "F1"}})
        self.write(j("naptan", "feed_info.json"), {"builtAt": "2026-11-30T10:44:56Z", "stops": 3})
        con = sqlite3.connect(self.osm)
        con.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
        con.executemany("INSERT INTO meta VALUES (?,?)", [("osm_base", "2026-11-28T21:20:38Z"), ("source", "e.pbf")])
        con.commit()
        con.close()
        self.engine = j("engine")
        open(os.path.join(self.engine, "draft_town.py"), "w").close()
        git = lambda *a: subprocess.run(["git", "-C", self.engine, *a], check=True, capture_output=True)
        git("init", "-q")
        git("add", ".")
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "e")
        self.sample = j("sample.csv")
        with open(self.sample, "w", encoding="utf-8") as fh:
            fh.write(SAMPLE)
        self.root = j("root")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def write(self, p, obj):
        with open(p, "w", encoding="utf-8") as fh:
            json.dump(obj, fh)

    def args(self, *extra):
        return ["run", "--sample", self.sample, "--engine", self.engine, "--root", self.root, "--db", self.db,
                "--naptan", self.naptan, "--ipn", self.ipn, "--osm-db", self.osm, *extra]

    def record(self):
        return sb.input_record(sb.main.__globals__["argparse"].Namespace(
            db=self.db, naptan=self.naptan, ipn=self.ipn, osm_db=self.osm, engine=self.engine))

    def run_quiet(self, argv):
        err = io.StringIO()
        from contextlib import redirect_stderr
        with redirect_stdout(io.StringIO()), redirect_stderr(err):
            return sb.main(argv), err.getvalue()

    def test_each_input_is_named_by_its_own_record(self):
        import hashlib
        r = self.record()
        self.assertEqual(r["bus"]["feedVersion"], "F1")
        self.assertEqual(r["naptan"]["builtAt"], "2026-11-30T10:44:56Z")
        self.assertEqual(r["osm"]["osmBase"], "2026-11-28T21:20:38Z")
        self.assertEqual(r["ons"]["sha256"], hashlib.sha256(b"name\nHere\n").hexdigest())
        self.assertEqual(len(r["engine"]["commit"]), 40)
        self.assertEqual(r["engine"]["modified"], False)
        self.assertEqual(sb.unknown_inputs(r), [])

    def test_a_run_whose_data_cannot_be_named_is_refused(self):
        import sqlite3
        con = sqlite3.connect(self.osm)
        con.execute("DELETE FROM meta WHERE key = 'osm_base'")
        con.commit()
        con.close()
        code, err = self.run_quiet(self.args())
        self.assertEqual(code, 2)
        self.assertIn("osm.osmBase unknown", err)
        self.assertFalse(os.path.exists(os.path.join(self.root, "runs.json")))

    def test_a_hand_file_that_is_not_there_is_refused_before_anything_is_built(self):
        code, err = self.run_quiet(self.args("--centres", os.path.join(self.root, "absent.csv")))
        self.assertEqual(code, 2)
        self.assertIn("--centres", err)

    def test_a_resume_on_other_data_is_refused(self):
        rec = self.record()
        rec["ons"]["sha256"] = "0" * 64
        self.write(os.path.join(self.root, "runs.json"), {"_run": {"engineCommit": rec["engine"]["commit"],
                                                                     "inputs": rec}})
        code, err = self.run_quiet(self.args("--resume"))
        self.assertEqual(code, 2)
        self.assertIn("ons changed", err)

    def test_the_same_data_at_another_path_is_the_same_identity(self):
        a, b = self.record(), self.record()
        b["bus"]["path"] = "elsewhere"
        self.assertEqual(sb.input_identity(a), sb.input_identity(b))
        b["bus"]["feedVersion"] = "F2"
        self.assertNotEqual(sb.input_identity(a), sb.input_identity(b))


def outcome(kind, kept=(), sheets=None):
    return {"kind": kind, "kept": list(kept), "sheets": sheets or ({"internal.svg": "a"} if kind == "S5" else {})}


class Gate(unittest.TestCase):
    """C9: a rebuild that loses a town's sheets, or most of its routes, is held."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def gate(self, published, rebuilt, *extra):
        pp, op = os.path.join(self.tmp, "published.json"), os.path.join(self.tmp, "outcomes.json")
        for p, o in ((pp, published), (op, rebuilt)):
            with open(p, "w", encoding="utf-8") as fh:
                json.dump(o, fh)
        from contextlib import redirect_stderr
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = sb.main(["gate", "--published", pp, "--outcomes", op, *extra])
        g = None
        if os.path.exists(os.path.join(self.tmp, "gate.json")):
            with open(os.path.join(self.tmp, "gate.json"), encoding="utf-8") as fh:
                g = json.load(fh)
        return code, g, out.getvalue() + err.getvalue()

    def test_a_town_that_newly_stops_red_is_held(self):
        code, g, out = self.gate({"A": outcome("S5", "1234")}, {"A": outcome("RED", "1234")})
        self.assertEqual(code, 1)
        self.assertEqual(g["A"]["decision"], "hold")
        self.assertIn("newly stops RED", g["A"]["why"])
        self.assertIn("Rebuild held: A", g["A"]["issue"]["title"])

    def test_a_town_that_draws_no_sheets_now_is_held(self):
        code, g, _ = self.gate({"A": outcome("S5", "12")}, {"A": outcome("census")})
        self.assertEqual((code, g["A"]["decision"]), (1, "hold"))
        self.assertIn("no longer drawn (census)", g["A"]["why"])

    def test_a_refused_rebuild_is_held_with_its_reason_in_words(self):
        # busmaps issue 1 read "Rebuilt: colours, routes 9, B, ..." -- the kind looked like a route.
        cur = dict(outcome("colours", "12"), refused=["13 lines to draw and 12 colours in the palette"])
        code, g, _ = self.gate({"A": outcome("S5", "12")}, {"A": cur})
        self.assertEqual((code, g["A"]["decision"]), (1, "hold"))
        self.assertEqual(g["A"]["why"], "not drawn, refused by the colour register: "
                                        "13 lines to draw and 12 colours in the palette")
        body = g["A"]["issue"]["body"]
        self.assertIn("**nothing drawn** - refused by the colour register", body)
        self.assertNotIn("Rebuilt: colours", body)
        self.assertIn("RUNBOOK.md#a-rebuild-held-email", body)

    def test_routes_falling_by_more_than_half_are_held(self):
        code, g, _ = self.gate({"A": outcome("S5", ["1", "2", "3", "4", "5"])},
                               {"A": outcome("S5", ["1", "2"], {"internal.svg": "b"})})
        self.assertEqual((code, g["A"]["decision"]), (1, "hold"))
        self.assertIn("routes fell from 5 to 2 (lost 3, 4, 5)", g["A"]["why"])

    def test_routes_falling_by_half_exactly_are_published(self):
        code, g, _ = self.gate({"A": outcome("S5", "1234")}, {"A": outcome("S5", "12", {"internal.svg": "b"})})
        self.assertEqual((code, g["A"]["decision"]), (0, "publish"))

    def test_the_same_number_of_other_routes_is_held(self):
        """R2 N54: 1, 2, 3, 4 becoming 5, 6, 7, 8 was "4 routes before and 4 now", and published."""
        code, g, _ = self.gate({"A": outcome("S5", "1234")}, {"A": outcome("S5", "5678", {"internal.svg": "b"})})
        self.assertEqual((code, g["A"]["decision"]), (1, "hold"))
        self.assertEqual(g["A"]["why"], "4 of its 4 routes are gone (lost 1, 2, 3, 4; new 5, 6, 7, 8)")
        code, g, _ = self.gate({"A": outcome("S5", "1234")}, {"A": outcome("S5", "3456", {"internal.svg": "b"})})
        self.assertEqual((code, g["A"]["decision"]), (0, "publish"))      # half are still there

    def test_the_gate_reads_the_lines_drawn_where_both_builds_say_them(self):
        """Ramsey's S1 lists 8 routes and its sheet draws 5; losing 3 of the 5 is most of the map."""
        was = dict(outcome("S5", "12345678"), colours={r: "#111111" for r in "12345"})
        now = dict(outcome("S5", "12678", {"internal.svg": "b"}), colours={r: "#111111" for r in "12"})
        code, g, _ = self.gate({"A": was}, {"A": now})
        self.assertEqual((code, g["A"]["why"]), (1, "routes fell from 5 to 2 (lost 3, 4, 5)"))
        code, g, _ = self.gate({"A": dict(was, colours={})}, {"A": now})      # an outcome from before colours
        self.assertEqual((code, g["A"]["decision"]), (0, "publish"))

    def test_the_same_sheets_are_unchanged_and_a_new_town_is_published(self):
        code, g, out = self.gate({"A": outcome("S5", "12"), "C": outcome("RED")},
                                 {"A": outcome("S5", "12"), "B": outcome("S5", "1"), "C": outcome("RED")})
        self.assertEqual(code, 0, out)
        self.assertEqual({k: v["decision"] for k, v in g.items() if not k.startswith("_")},
                         {"A": "unchanged", "B": "publish", "C": "none"})

    def test_a_release_needs_a_name_and_a_reason(self):
        pub, new = {"A": outcome("S5", "1234")}, {"A": outcome("S5", "1", {"internal.svg": "b"})}
        code, _, out = self.gate(pub, new, "--release", "A")
        self.assertEqual(code, 2)
        self.assertIn("no reason given", out)
        code, _, _ = self.gate(pub, new, "--release", "Z=gone")
        self.assertEqual(code, 2)
        code, g, out = self.gate(pub, new, "--release", "A=the 2, 3 and 4 were withdrawn on 1 Dec")
        self.assertEqual(code, 0, out)
        self.assertEqual(g["A"]["decision"], "publish")
        self.assertEqual(g["A"]["released"], "the 2, 3 and 4 were withdrawn on 1 Dec")
        self.assertNotIn("issue", g["A"])

    # plan C15 item 2: a published route keeps its colour unless the register was edited.
    def coloured(self, colours, kept="12", sheets="a"):
        return dict(outcome("S5", kept, {"internal.svg": sheets}), colours=colours)

    def test_a_recolouring_the_register_does_not_explain_is_held(self):
        pub = {"A": self.coloured({"1": "#4477AA", "2": "#EE6677"})}
        new = {"A": self.coloured({"1": "#4477AA", "2": "#CCBB44"}, sheets="b")}
        reg = os.path.join(self.tmp, "colours.json")
        with open(reg, "w", encoding="utf-8") as fh:
            json.dump({"A": {"routes": {"1": {"colour": "#4477AA"}, "2": {"colour": "#EE6677"}}}}, fh)
        code, g, out = self.gate(pub, new, "--register", reg)
        self.assertEqual((code, g["A"]["decision"]), (1, "hold"), out)
        self.assertIn("2 #EE6677 to #CCBB44", g["A"]["why"])
        code, g, _ = self.gate(pub, new)          # no register: nothing explains it either
        self.assertEqual(g["A"]["decision"], "hold")

    def test_a_recolouring_made_in_the_register_is_published(self):
        pub = {"A": self.coloured({"1": "#4477AA", "2": "#EE6677"})}
        new = {"A": self.coloured({"1": "#4477AA", "2": "#CCBB44"}, sheets="b")}
        reg = os.path.join(self.tmp, "colours.json")
        with open(reg, "w", encoding="utf-8") as fh:
            json.dump({"A": {"routes": {"1": {"colour": "#4477AA"}, "2": {"colour": "#ccbb44"}}}}, fh)
        code, g, out = self.gate(pub, new, "--register", reg)
        self.assertEqual((code, g["A"]["decision"]), (0, "publish"), out)
        self.assertIn("recoloured by the register: 2 #EE6677 to #CCBB44", g["A"]["why"])

    def test_a_published_town_with_no_colours_recorded_is_not_held_for_them(self):
        new = {"A": self.coloured({"1": "#332288", "2": "#CCBB44"}, sheets="b")}
        code, g, _ = self.gate({"A": outcome("S5", "12")}, new)
        self.assertEqual((code, g["A"]["decision"]), (0, "publish"))

    def test_an_empty_rebuild_is_not_a_pass(self):
        code, _, out = self.gate({"A": outcome("S5", "1")}, {})
        self.assertEqual(code, 3)
        self.assertIn("nothing to gate", out)


if __name__ == "__main__":
    unittest.main()
