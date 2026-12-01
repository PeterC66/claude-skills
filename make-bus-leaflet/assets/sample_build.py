#!/usr/bin/env python3
"""sample_build.py -- build a sample of places unattended, classify the outcomes, carry judgements forward.

One driver for every sample and for the national run, replacing the trial harness's copied and
hand-edited `run_all.py` (its `SAMPLE =` and `ENGINE =` lines edited per root) and its per-sample
`*_areas.py`, `*_classify.py` and `*_verdicts.py` (buses-data plan "Every English town, unattended",
"What running the samples taught, 30 November"). The sample, the engine and the build root are
arguments; the bus database is the one national database for the feed version
(national_feed_build.py), so there is no per-sample area list to work out and no database to build.

Three steps, each a sub-command:

  run       Build every place in the sample CSV with `draft_town.py --ons`, which checks the ONS
            point against the name itself (centre_check.py) and refuses before any folder is made.
            Logs go to <root>/logs/<town>.log and one record per place to <root>/runs.json, written
            after every place, with the engine commit and the feed version beside it.
  classify  Read any root's run records (this driver's, or the trial's runs_*.json, whose keys this
            keeps) and its town folders, and write one outcome per place: centre / census / RED /
            T6 / sanity / S5 / other, the band by routes within 1 km, the census's routes against
            the draft's, the T6 and sanity lines, and a SHA-256 of each drawn sheet.
  judge     Merge a previous sample's judgements (a verdicts JSON: `verdict` on an S5 place,
            `refusalJudged` on a T6 or sanity refusal) into these outcomes. A judgement is carried
            only when the place's outcome, kept routes and check lines are the same and -- for any
            place that drew sheets, a refused one too -- both sheets are byte-identical to the
            judged ones once their build-date stamps are masked (their hashes from
            --prev-outcomes, a `classify` of the judged root). Every other place is listed TO JUDGE
            by a person, with what changed. Prints the band table. Exit 0 when every judgement
            carried and nothing is left to judge, 1 otherwise.

Run from any folder. Every <...> is a path you choose; there are no other placeholders:

  python -I sample_build.py run --sample <sample.csv> --engine <engine assets> --root <build root>
         --db <bus.sqlite> --naptan <naptan.sqlite> --ipn <ipn.csv> --osm-db <osm index.sqlite>
         [--offline] [--dead-proxy] [--only "Name,Name"] [--resume]
  python -I sample_build.py classify --sample <sample.csv> --root <build root> [--runs <runs json>]
         [--out <outcomes.json>]
  python -I sample_build.py judge --outcomes <outcomes.json> --verdicts <verdicts.json>
         --prev-outcomes <judged root's outcomes.json> [--out <judged outcomes.json>]

  <sample.csv>       a drawn sample: name, district, lat, lon, routes_1.0km, routes_1.0km_list
  <engine assets>    the make-bus-leaflet/assets folder of the engine commit to run (a worktree
                     pinned to that commit, so a run says which engine drew it)
  <build root>       an empty folder (or a resumed one): Areas/, logs/ and runs.json go here
  <bus.sqlite>       the feed version's national database, national_feed_build.py's output
  <naptan.sqlite>, <ipn.csv>, <osm index.sqlite>
                     the NaPTAN register (naptan_build.py), the ONS Index of Place Names, and the
                     local OpenStreetMap index (osm_index.py)
  --offline          passed to draft_town.py: no host is reached
  --dead-proxy       point HTTP(S)_PROXY at the discard port 127.0.0.1:9 with NODE_USE_ENV_PROXY=1,
                     so any request a build still makes fails instead of leaving the laptop

`run` refuses (exit 2) before building anything when node cannot load the renderer's modules
from the engine folder: a pinned engine worktree has none of its own, so run `npm ci` in its
make-bus-leaflet folder or set NODE_PATH to a node_modules installed from the same lock file.

A place's folder is its name without the bracketed district ("Rock (Horsham)" -> Areas/Rock), as
draft_town.py names it. Places run one at a time: draft_town.py writes stage files beside each other
and a shared register beside the database, and the proof of a run is that it can be repeated.
"""
import argparse
import csv
import glob
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from collections import Counter, defaultdict

CENTRE_RE = re.compile(r"^CENTRE (\{.*\})\s*$", re.M)


def town_name(n):
    return re.sub(r"\s*\(.*\)", "", n).strip()


def band(n):
    return "two" if n == 2 else ("3-5" if n <= 5 else "6+")


def load_json(p, default=None):
    if p and os.path.exists(p):
        with open(p, encoding="utf-8") as fh:
            return json.load(fh)
    return default


def dump_json(obj, p):
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(obj, fh, indent=1, ensure_ascii=False)
        fh.write("\n")
    os.replace(tmp, p)


def sample_rows(path):
    with open(path, encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def engine_commit(engine):
    try:
        return subprocess.run(["git", "-C", engine, "rev-parse", "HEAD"], capture_output=True,
                              text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def feed_version(db):
    info = load_json(os.path.join(os.path.dirname(os.path.abspath(db)), "feed_info.json"), {})
    return (info.get("feed_info") or {}).get("feed_version")


# ---------------------------------------------------------------------- run
# The node modules a draft needs that are not part of Node itself: render.js's rasteriser.
# A pinned engine worktree has no node_modules of its own, and the first proof run on the
# national database (1 Dec 2026) built three places before a drawn one failed at S5 on it.
NODE_MODULES = ("sharp",)


def node_modules_missing(engine, env):
    out = []
    for mod in NODE_MODULES:
        try:
            p = subprocess.run(["node", "-e", f"require.resolve({mod!r})"], cwd=engine, env=env,
                               capture_output=True, text=True)
            if p.returncode:
                out.append(mod)
        except OSError:
            return ["node"]
    return out


def cmd_run(a):
    for flag, path in (("--sample", a.sample), ("--db", a.db), ("--naptan", a.naptan), ("--ipn", a.ipn),
                       ("--osm-db", a.osm_db)):
        if not os.path.isfile(path):
            print(f"{flag} {path!r} is not a file", file=sys.stderr)
            return 2
    draft = os.path.join(a.engine, "draft_town.py")
    if not os.path.isfile(draft):
        print(f"--engine {a.engine!r} has no draft_town.py", file=sys.stderr)
        return 2
    env = dict(os.environ)
    if a.dead_proxy:
        env.update(HTTPS_PROXY="http://127.0.0.1:9", HTTP_PROXY="http://127.0.0.1:9",
                   https_proxy="http://127.0.0.1:9", http_proxy="http://127.0.0.1:9",
                   NODE_USE_ENV_PROXY="1", NO_PROXY="", no_proxy="")
    missing = node_modules_missing(a.engine, env)
    if missing:
        print(f"--engine {a.engine!r}: node cannot load {', '.join(missing)} from there, so every drawn place "
              f"would fail at S5 (render.js). Run `npm ci` in the engine's make-bus-leaflet folder, or set "
              f"NODE_PATH to a node_modules installed from the same package-lock.json", file=sys.stderr)
        return 2
    os.makedirs(os.path.join(a.root, "logs"), exist_ok=True)
    out_path = os.path.join(a.root, "runs.json")
    doc = load_json(out_path, {}) if a.resume else {}
    meta = {"sample": os.path.abspath(a.sample), "engine": os.path.abspath(a.engine),
            "engineCommit": engine_commit(a.engine), "db": os.path.abspath(a.db), "feedVersion": feed_version(a.db),
            "naptan": a.naptan, "ipn": a.ipn, "osmDb": a.osm_db, "offline": a.offline, "deadProxy": a.dead_proxy}
    if a.resume and doc.get("_run") and doc["_run"].get("engineCommit") != meta["engineCommit"]:
        print(f"--resume: {out_path} was run on engine {doc['_run'].get('engineCommit')}, not "
              f"{meta['engineCommit']}; a sample is one engine", file=sys.stderr)
        return 2
    doc["_run"] = meta
    only = {x.strip() for x in a.only.split(",") if x.strip()}
    for r in sample_rows(a.sample):
        town = town_name(r["name"])
        if only and town not in only and r["name"] not in only:
            continue
        if a.resume and r["name"] in doc:
            continue
        cmd = [sys.executable, draft, town, "--region", r["district"], "--district", r["district"],
               "--ons", f"{r['lat']},{r['lon']}", "--buses-root", a.root, "--db", a.db,
               "--naptan", a.naptan, "--ipn", a.ipn, "--osm-db", a.osm_db,
               "--page-name", r["name"]]   # the full name makes the sheet's page address (engine 1.0.1)
        if a.offline:
            cmd.append("--offline")
        log = os.path.join(a.root, "logs", f"{town}.log")
        t0 = time.time()
        with open(log, "w", encoding="utf-8") as fh:
            p = subprocess.run(cmd, cwd=a.engine, stdout=fh, stderr=subprocess.STDOUT, text=True,
                               encoding="utf-8", env=env)
        secs = round(time.time() - t0)
        with open(log, encoding="utf-8", errors="replace") as fh:
            text = fh.read()
        m = CENTRE_RE.search(text)
        centre = json.loads(m.group(1)) if m else None
        rec = {"town": town, "exit": p.returncode, "seconds": secs, "centre": centre, "tail": text[-1500:]}
        if "REFUSED (centre check)" in text:
            rec.update(exit=None, refusedAtCentre=True)
        doc[r["name"]] = rec
        dump_json(doc, out_path)
        src = centre["source"] if centre else "?"
        print(f"{r['name']}: centre {src}, exit {rec['exit']} in {secs}s", flush=True)
    return 0


# ---------------------------------------------------------------------- classify
# The stamps a sheet takes from its BUILD DATE, not from its data: the footer's "build 1.0 · 1 Dec
# 2026" and the two month lines that follow from it. A sample rebuilt a day later differs in these
# and nothing else (all 44 sheets of the fifth sample, rebuilt on the national database on 1 Dec
# 2026), so they are masked before hashing and a judgement survives a change of day.
DATE_STAMPS = [
    (re.compile(r"build (\d+\.\d+) · \d{1,2} [A-Z][a-z]{2} \d{4}"), r"build \1 · <date>"),
    (re.compile(r"\(from [A-Z][a-z]+ \d{4}\)"), "(from <month>)"),
    (re.compile(r"Valid from [A-Z][a-z]+ \d{4}"), "Valid from <month>"),
]


def mask_dates(text):
    for rx, sub in DATE_STAMPS:
        text = rx.sub(sub, text)
    return text


def sheet_hashes(root, town):
    """SHA-256 of the newest S4 run's internal.svg and external.svg, where they exist, with the
    build-date stamps masked (DATE_STAMPS)."""
    runs = sorted(glob.glob(os.path.join(root, "Areas", town, "S4-generate", "*", "")))
    out = {}
    for d in runs[-1:]:
        for name in ("internal.svg", "external.svg"):
            f = os.path.join(d, name)
            if os.path.exists(f):
                with open(f, encoding="utf-8") as fh:
                    out[name] = hashlib.sha256(mask_dates(fh.read()).encode("utf-8")).hexdigest()
    return out


def classify_place(root, row, run):
    town = run["town"]
    base = {"band": band(int(row["routes_1.0km"])), "count": [x.split(" (")[0] for x in row["routes_1.0km_list"].split("; ") if x]}
    if run.get("refusedAtCentre"):
        return dict(base, kind="centre", exit=None, secs=0, centre="refused",
                    why=(run.get("centre") or {}).get("why", ""), kept=[], missing=[], t6=[], sanityHard=[],
                    lost=[], tail="", sheets={})
    logf = os.path.join(root, "logs", town + ".log")
    log = ""
    if os.path.exists(logf):
        with open(logf, encoding="utf-8", errors="replace") as fh:
            log = fh.read()
    t6 = re.findall(r"T6: silent faults: (\w+)(?: \(([^)]*)\))?", log)
    san = re.findall(r"T6: sanity HARD (.*)", log)
    lost = re.findall(r"  LOST (\S+) \(([^)]*)\): .*?; (ends \d+|.*?)[;,]", log)
    if "REFUSED (services census)" in log:
        kind = "census"
    elif "STOPPED (RED)" in log:
        kind = "RED"
    elif "REFUSED (T6 checks)" in log:
        kind = "T6" if any(v in ("FAIL", "BLIND") for v, _ in t6) else "sanity"
    elif run["exit"] == 0 and os.path.exists(os.path.join(root, "Areas", town, "_latest", "external.jpg")):
        kind = "S5"
    else:
        kind = "other"
    kept = []
    for f in sorted(glob.glob(os.path.join(root, "Areas", town, "S1-services", "*", "routes.draft.json")))[-1:]:
        kept = load_json(f, {}).get("routeOrder") or []
    return dict(base, kind=kind, exit=run["exit"], secs=run["seconds"],
                centre=(run.get("centre") or {}).get("source"), kept=kept,
                missing=[c for c in base["count"] if c not in kept],
                t6=[f"{v} ({w})" if w else v for v, w in t6], sanityHard=san,
                lost=[f"{x} ({y})" for x, y, _ in lost], tail=run["tail"][-300:] if kind == "other" else "",
                sheets=sheet_hashes(root, town))


def cmd_classify(a):
    runs_path = a.runs or os.path.join(a.root, "runs.json")
    runs = load_json(runs_path)
    if runs is None:
        print(f"no run records at {runs_path}", file=sys.stderr)
        return 2
    out, missing = {}, []
    for row in sample_rows(a.sample):
        run = runs.get(row["name"])
        if not run:
            missing.append(row["name"])
            continue
        out[row["name"]] = classify_place(a.root, row, run)
    dest = a.out or os.path.join(a.root, "outcomes.json")
    dump_json(out, dest)
    print(f"{len(out)} places classified -> {dest}")
    if missing:
        print(f"NOT RUN ({len(missing)}): {', '.join(missing)}")
    print_table(out)
    return 1 if missing else 0


# ---------------------------------------------------------------------- judge
COMPARED = ("kind", "kept", "t6", "sanityHard")


def cmd_judge(a):
    o = load_json(a.outcomes)
    v = load_json(a.verdicts)
    prev = load_json(a.prev_outcomes)
    to_judge, carried = {}, 0
    for name, cur in o.items():
        old = v.get(name)
        if old is None:
            to_judge[name] = ["not in the judged sample"]
            continue
        diffs = [f"{k}: {old.get(k)!r} -> {cur.get(k)!r}" for k in COMPARED if old.get(k) != cur.get(k)]
        ph = (prev.get(name) or {}).get("sheets") or {}
        if cur["kind"] == "S5" or ph or cur.get("sheets"):
            if not ph:
                diffs.append("no hash of the judged sheets")
            elif ph != cur.get("sheets"):
                diffs.append("sheets: " + ", ".join(k for k in sorted(set(ph) | set(cur.get("sheets", {})))
                                                    if ph.get(k) != cur.get("sheets", {}).get(k)) + " differ")
        if diffs:
            to_judge[name] = diffs
            continue
        for k in ("verdict", "refusalJudged", "why"):
            if k in old:
                cur[k] = old[k]
        carried += 1
    missing = sorted(set(v) - set(o))
    for name in missing:
        to_judge[name] = ["judged before, not in these outcomes"]
    if a.out:
        dump_json(o, a.out)
    print(f"{carried} of {len(o)} judgements carried; {len(to_judge)} to judge")
    for name, d in to_judge.items():
        print(f"  TO JUDGE {name}: " + "; ".join(d))
    print_table(o)
    return 0 if not to_judge else 1


def print_table(o):
    t = defaultdict(Counter)
    for x in o.values():
        for b in (x["band"], "All"):
            t[b]["places"] += 1
            t[b][x["kind"]] += 1
            if x["kind"] == "S5" and x.get("verdict"):
                t[b][x["verdict"]] += 1
    for b in ("two", "3-5", "6+", "All"):
        c = t[b]
        s5 = c["S5"]
        print(f"{b:4} places {c['places']:2} S5 {s5:2} usable {c['usable']:2} "
              f"({round(100 * c['usable'] / s5) if s5 else 0}%) faults {c['faults']:2} false {c['false']} "
              f"centre {c['centre']} census {c['census']} T6 {c['T6']} sanity {c['sanity']} RED {c['RED']} other {c['other']}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--sample", required=True)
    r.add_argument("--engine", required=True)
    r.add_argument("--root", required=True)
    r.add_argument("--db", required=True)
    r.add_argument("--naptan", required=True)
    r.add_argument("--ipn", required=True)
    r.add_argument("--osm-db", required=True)
    r.add_argument("--offline", action="store_true")
    r.add_argument("--dead-proxy", action="store_true")
    r.add_argument("--only", default="")
    r.add_argument("--resume", action="store_true", help="skip places already in <root>/runs.json")
    c = sub.add_parser("classify")
    c.add_argument("--sample", required=True)
    c.add_argument("--root", required=True)
    c.add_argument("--runs", default=None, help="default <root>/runs.json; the trial's runs_*.json also reads")
    c.add_argument("--out", default=None, help="default <root>/outcomes.json")
    j = sub.add_parser("judge")
    j.add_argument("--outcomes", required=True)
    j.add_argument("--verdicts", required=True)
    j.add_argument("--prev-outcomes", required=True)
    j.add_argument("--out", default=None)
    a = ap.parse_args(argv)
    return {"run": cmd_run, "classify": cmd_classify, "judge": cmd_judge}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
