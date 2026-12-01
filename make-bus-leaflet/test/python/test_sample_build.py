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


if __name__ == "__main__":
    unittest.main()
