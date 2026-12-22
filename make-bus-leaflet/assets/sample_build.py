#!/usr/bin/env python3
"""sample_build.py -- build a sample of places unattended, classify the outcomes, carry judgements forward.

One driver for every sample and for the national run, replacing the trial harness's copied and
hand-edited `run_all.py` (its `SAMPLE =` and `ENGINE =` lines edited per root) and its per-sample
`*_areas.py`, `*_classify.py` and `*_verdicts.py` (buses-data plan "Every English town, unattended",
"What running the samples taught, 30 November"). The sample, the engine and the build root are
arguments; the bus database is the one national database for the feed version
(national_feed_build.py), so there is no per-sample area list to work out and no database to build.

Four steps, each a sub-command:

  run       Build every place in the sample CSV with `draft_town.py --ons`, which checks the ONS
            point against the name itself (centre_check.py) and refuses before any folder is made.
            Logs go to <root>/logs/<town>.log and one record per place to <root>/runs.json, written
            after every place. Its `_run.inputs` names the data (plan C5): the bus feed version,
            the NaPTAN register's build time, the ONS index's SHA-256, the OpenStreetMap extract's
            replication timestamp and the engine commit (and tag), each read from the input's own
            record. `run` refuses (exit 2) when any of these is unknown, and `--resume` refuses
            when the inputs differ from the ones the root was started on.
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
  gate      The change gate for an unattended rebuild (plan C9). Compare a rebuild's outcomes with
            the outcomes of the builds now published, place by place: publish, unchanged, none (no
            sheets before or now), or HOLD -- keep the published sheets and open an issue -- when a
            place that drew sheets now stops RED, draws none, or draws fewer than half the routes
            it drew, or (plan C15) gives a published route another colour when the colour register
            given by --register does not say so. Writes gate.json with each decision and, for a hold, the issue's title and
            body. A held place is published only by `--release "<place>=<why>"`, by name and with a
            reason. Exit 0 when nothing is held, 1 when something is, 3 when --outcomes is empty.

Run from any folder. Every <...> is a path you choose; there are no other placeholders:

  python -I sample_build.py run --sample <sample.csv> --engine <engine assets> --root <build root>
         --db <bus.sqlite> --naptan <naptan.sqlite> --ipn <ipn.csv> --osm-db <osm index.sqlite>
         [--offline] [--dead-proxy] [--only "Name,Name"] [--resume]
         [--colours <colours.json>] [--feed-lacks <feed-lacks.json>] [--centres <centres-by-hand.csv>]
  python -I sample_build.py classify --sample <sample.csv> --root <build root> [--runs <runs json>]
         [--out <outcomes.json>]
  python -I sample_build.py judge --outcomes <outcomes.json> --verdicts <verdicts.json>
         --prev-outcomes <judged root's outcomes.json> [--out <judged outcomes.json>]
  python -I sample_build.py gate --published <published outcomes.json> --outcomes <outcomes.json>
         [--register <colours.json>] [--min-share 0.5] [--release "<place>=<why the change is real>"]...
         [--out <gate.json>]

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
  <colours.json>     the colour register, one entry per place keyed by its name as the CSV spells it
                     (busmaps state/colours.json; colour_register.py says what an entry holds). `run`
                     passes it to each draft, which writes the place's new entry to its S3 run;
                     `classify` reads that back as the outcome's `register`, beside `colours`, the
                     colours drawn; `gate --register` is the register as committed BEFORE the run, so a
                     colour a person edited into it is a recolouring and any other change is held
  <feed-lacks.json>  busmaps towns/feed-lacks.json: the buses the feed lacks, per place, as buses-data's
                     service-facts register words them for a sheet; each draft prints its place's
                     in a map note
  <centres-by-hand.csv>  busmaps towns/centres-by-hand.csv: the towns whose centre a person chose, by
                     the name the CSV spells, each with its reason; a draft of one is drawn round
                     that point instead of the centre check's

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

# `python -I` (how this driver is run) leaves the script's own folder off the path, so the one
# engine module this imports is named by its folder.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import colour_register  # noqa: E402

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


# ---------------------------------------------------------------------- inputs (plan C5)
# A sheet can be rebuilt from the same data only if the run says WHICH data, not where it lay:
# a path is reused by the next feed, register or extract. Each input is named by the record its
# own builder wrote beside it (feed_info.json for the bus database and the NaPTAN register, the
# OpenStreetMap index's meta table), and the ONS index, which has no builder of ours, by its
# SHA-256. The paths are kept beside, for finding the files, and play no part in the identity.
PATH_KEYS = ("path",)


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sqlite_meta(p):
    import sqlite3
    try:
        con = sqlite3.connect(f"file:{os.path.abspath(p)}?mode=ro", uri=True)
        try:
            return dict(con.execute("SELECT key, value FROM meta").fetchall())
        finally:
            con.close()
    except sqlite3.Error:
        return {}


def engine_identity(engine):
    def git(*args):
        try:
            return subprocess.run(["git", "-C", engine, *args], capture_output=True, text=True,
                                  check=True).stdout.strip()
        except (OSError, subprocess.CalledProcessError):
            return None
    commit = git("rev-parse", "HEAD")
    status = git("status", "--porcelain", "--untracked-files=no", "--", ".")
    return {"path": os.path.abspath(engine), "commit": commit,
            "tag": git("describe", "--tags", "--exact-match", "HEAD") or None,
            "modified": None if status is None else bool(status)}


def input_record(a):
    """What each input IS, read from the input itself (plan C5). A value of None is unknown."""
    bus = load_json(os.path.join(os.path.dirname(os.path.abspath(a.db)), "feed_info.json"), {})
    nap = load_json(os.path.join(os.path.dirname(os.path.abspath(a.naptan)), "feed_info.json"), {})
    osm = sqlite_meta(a.osm_db)
    return {
        "bus": {"path": os.path.abspath(a.db), "feedVersion": (bus.get("feed_info") or {}).get("feed_version"),
                "built": bus.get("built")},
        "naptan": {"path": os.path.abspath(a.naptan), "builtAt": nap.get("builtAt"), "stops": nap.get("stops")},
        "ons": {"path": os.path.abspath(a.ipn), "file": os.path.basename(a.ipn), "sha256": sha256_file(a.ipn)},
        "osm": {"path": os.path.abspath(a.osm_db), "osmBase": osm.get("osm_base") or None,
                "source": osm.get("source"), "built": osm.get("built")},
        "engine": engine_identity(a.engine),
        # plan C15: what the drafts read beyond the data. Not in IDENTITY: a register is written by
        # every run, and a build without one is still a build.
        **{k: {"path": os.path.abspath(p), "sha256": sha256_file(p)}
           for k, p in (("colours", getattr(a, "colours", None)), ("feedLacks", getattr(a, "feed_lacks", None)),
                        ("centres", getattr(a, "centres", None)))
           if p and os.path.isfile(p)},
    }


# The field that names each input. Without it a sheet cannot be traced to its data, so `run`
# refuses before building anything rather than writing sheets nobody can reproduce.
IDENTITY = (("bus", "feedVersion"), ("naptan", "builtAt"), ("ons", "sha256"), ("osm", "osmBase"),
            ("engine", "commit"))


def unknown_inputs(rec):
    return [f"{k}.{f}" for k, f in IDENTITY if not (rec.get(k) or {}).get(f)]


def input_identity(rec):
    """The record without its paths: two runs on the same data have the same identity."""
    return {k: {f: v for f, v in (rec.get(k) or {}).items() if f not in PATH_KEYS} for k in sorted(rec)}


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
                       ("--osm-db", a.osm_db), *([("--centres", a.centres)] if a.centres else [])):
        if not os.path.isfile(path):
            print(f"{flag} {path!r} is not a file", file=sys.stderr)
            return 2
    draft = os.path.join(a.engine, "draft_town.py")
    if not os.path.isfile(draft):
        print(f"--engine {a.engine!r} has no draft_town.py", file=sys.stderr)
        return 2
    inputs = input_record(a)
    unknown = unknown_inputs(inputs)
    if unknown:
        print(f"cannot name the data this run would read ({', '.join(unknown)} unknown), so no sheet it drew "
              f"could be rebuilt from the same data (plan C5). The bus database and the NaPTAN register need "
              f"the feed_info.json their builders write beside them, the OpenStreetMap index its meta table "
              f"(osm_index.py), and the engine a git checkout", file=sys.stderr)
        return 2
    if inputs["engine"]["modified"]:
        print(f"WARNING --engine {a.engine!r} has modified tracked files, so its commit "
              f"{inputs['engine']['commit']} is not exactly what draws these sheets", file=sys.stderr)
    os.makedirs(os.path.join(a.root, "logs"), exist_ok=True)
    out_path = os.path.join(a.root, "runs.json")
    doc = load_json(out_path, {}) if a.resume else {}
    meta = {"sample": os.path.abspath(a.sample), "engine": os.path.abspath(a.engine),
            "engineCommit": inputs["engine"]["commit"], "db": os.path.abspath(a.db),
            "feedVersion": inputs["bus"]["feedVersion"],
            "naptan": a.naptan, "ipn": a.ipn, "osmDb": a.osm_db, "offline": a.offline, "deadProxy": a.dead_proxy,
            "inputs": inputs}
    prev = doc.get("_run") if a.resume else None
    if prev and prev.get("engineCommit") != meta["engineCommit"]:
        print(f"--resume: {out_path} was run on engine {prev.get('engineCommit')}, not "
              f"{meta['engineCommit']}; a sample is one engine", file=sys.stderr)
        return 2
    if prev and prev.get("inputs") and input_identity(prev["inputs"]) != input_identity(inputs):
        changed = [k for k in sorted(inputs)
                   if input_identity(prev["inputs"]).get(k) != input_identity(inputs).get(k)]
        print(f"--resume: {out_path} was run on other data ({', '.join(changed)} changed); a run is one "
              f"set of inputs, so start a new build root", file=sys.stderr)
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
        for flag, path in (("--colours", a.colours), ("--feed-lacks", a.feed_lacks), ("--centres", a.centres)):
            if path:
                cmd += [flag, os.path.abspath(path)]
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


def refusal_reasons(root, town):
    """The reasons a refused draft gave, read from the DRAFT-REVIEW.md that draft_town.py's
    refuse_at_s1 writes beside the town. The log names only the check that refused, so without
    this a held town's issue said "no longer drawn (colours)" and nobody could tell why (busmaps
    issue 1, Huntingdon, 4 December 2026: thirteen lines and twelve colours)."""
    p = os.path.join(root, "Areas", town, "DRAFT-REVIEW.md")
    if not os.path.exists(p):
        return []
    with open(p, encoding="utf-8", errors="replace") as fh:
        text = fh.read()
    if "**REFUSED at" not in text:
        return []
    return [ln[2:].strip() for ln in text.splitlines() if ln.startswith("- ")][:5]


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
    elif "REFUSED (one number, two buses)" in log:
        kind = "numbers"
    elif "REFUSED (no services left to draw)" in log:
        kind = "services"
    elif "REFUSED (road box too big)" in log:
        kind = "roadbox"
    elif "REFUSED (colours)" in log:
        kind = "colours"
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
    # plan C15: the colours the newest config draws, and the register entry it wrote beside it
    colours, register = {}, None
    for d in sorted(glob.glob(os.path.join(root, "Areas", town, "S3-config", "*", "")))[-1:]:
        colours = (load_json(os.path.join(d, "routes.json"), {}) or {}).get("palette") or {}
        register = load_json(os.path.join(d, "colours.json"))
    return dict(base, kind=kind, exit=run["exit"], secs=run["seconds"],
                centre=(run.get("centre") or {}).get("source"), kept=kept,
                missing=[c for c in base["count"] if c not in kept],
                t6=[f"{v} ({w})" if w else v for v, w in t6], sanityHard=san,
                lost=[f"{x} ({y})" for x, y, _ in lost], tail=run["tail"][-300:] if kind == "other" else "",
                sheets=sheet_hashes(root, town), colours=colours, register=register,
                refused=refusal_reasons(root, town) if kind != "S5" else [])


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


# ---------------------------------------------------------------------- gate (plan C9)
# Nobody looks at an unattended rebuild, so a broken or partial feed would replace good sheets with
# thin ones, or take a town's sheets down, and nobody would know. The gate compares each rebuilt
# town with its last PUBLISHED outcome and holds a town -- its published sheets stay, and an issue
# is opened -- when it drew sheets before and now:
#   * stops RED, or draws none at all (refused, or failed), or
#   * still draws fewer than MIN_SHARE of the routes it drew before (plan C9: "fall by more than about
#     half"), asked of WHICH routes and not of how many: 1, 2, 3, 4 becoming 5, 6, 7, 8 published as "4
#     routes before and 4 now" until engine 1.2.16 (codebase review 7, R2 N54).
# A real change -- a service withdrawn -- looks the same, which is why a held town is released by a
# person, by name and with a reason (--release), and never by a flag that releases everything.
MIN_SHARE = 0.5


def drawn_routes(prev, cur):
    """The routes each outcome's sheet draws a line for, before and now: the coloured ones where BOTH
    outcomes have them, else S1's list for both. S1 counts what is folded into another's line (Ramsey
    lists 8 and draws 5), and an old outcome has no colours, so the two must be read the same way."""
    if prev.get("colours") and cur.get("colours"):
        return list(prev["colours"]), list(cur["colours"])
    return list(prev.get("kept") or []), list(cur.get("kept") or [])


def gate_place(prev, cur, min_share, register_entry=None):
    """One town's decision: publish / unchanged / hold / none, with the reason."""
    was = bool(prev) and prev.get("kind") == "S5"
    now = cur.get("kind") == "S5"
    if not was:
        return ("publish", "new sheets" if prev is None else f"drawn now, {prev.get('kind')} before") if now \
            else ("none", f"no sheets before or now ({cur.get('kind')})")
    if not now:
        reasons = cur.get("refused") or []
        if cur.get("kind") == "RED":
            why = "newly stops RED"
        elif reasons:
            why = f"not drawn, {stopped_by(cur.get('kind'))}: {reasons[0]}"
        else:
            why = f"no longer drawn ({cur.get('kind')})"
        return "hold", why
    was_drawn, now_drawn = drawn_routes(prev, cur)
    n0, n1 = len(was_drawn), len(now_drawn)
    lost = [r for r in was_drawn if r not in now_drawn]
    if n0 - len(lost) < min_share * n0:
        new = [r for r in now_drawn if r not in was_drawn]
        return "hold", (f"routes fell from {n0} to {n1} (lost {', '.join(lost)})" if n1 < n0 and not new else
                        f"{len(lost)} of its {n0} routes are gone (lost {', '.join(lost)}; new {', '.join(new) or 'none'})")
    if prev.get("sheets") and prev.get("sheets") == cur.get("sheets"):
        return "unchanged", "same sheets"
    # plan C15 item 2: a route keeps its colour, and only a person changes it, by editing the
    # register. A published route drawn in another colour that the register does not give it is an
    # engine or data fault, and a reader who knew the old colour would be misled, so it is held.
    edited, unexplained = colour_register.changed_colours(prev.get("colours"), cur.get("colours"),
                                                          register_entry)
    if unexplained:
        return "hold", "colours changed without an edit to the colour register (" + ", ".join(
            f"{r} {a} to {b}" for r, a, b in unexplained) + ")"
    return "publish", f"redrawn, {n0} routes before and {n1} now" + (
        "; recoloured by the register: " + ", ".join(f"{r} {a} to {b}" for r, a, b in edited) if edited else "")


# What stopped a rebuild that drew nothing, in words: the outcome's kind alone, printed beside
# a route list, read as though "colours" were a route (busmaps issue 1).
STOPPED_BY = {"RED": "stopped RED by the complexity score", "colours": "refused by the colour register",
              "census": "refused by the services census", "T6": "refused by the T6 checks",
              "sanity": "refused by the T6 sanity checks", "centre": "refused at the town centre",
              "numbers": "refused because one route number is two different buses",
              "services": "refused because no bus service was left to draw",
              "roadbox": "refused because its routes need more road than a build will read",
              "other": "the build failed"}
RUNBOOK = "https://github.com/PeterC66/busmaps/blob/main/RUNBOOK.md#a-rebuild-held-email"


def stopped_by(kind):
    return STOPPED_BY.get(kind, f"stopped ({kind})")


def issue_for(name, prev, cur, why):
    routes = lambda o: ", ".join(o.get("kept") or []) or "none"
    if cur.get("kind") == "S5":
        rebuilt = f"- Rebuilt: sheets drawn, routes {routes(cur)}\n"
    else:
        rebuilt = (f"- Rebuilt: **nothing drawn** - {stopped_by(cur.get('kind'))}. "
                   f"Routes in the feed: {routes(cur)}\n"
                   + "".join(f"  - {r}\n" for r in cur.get("refused") or []))
    body = (f"The unattended rebuild of **{name}** was held by the change gate: {why}.\n\n"
            f"- Published: sheets drawn, routes {routes(prev)}\n" + rebuilt + "\n"
            "The published sheets were kept. A broken or partial bus feed looks like this, and so does a "
            "real withdrawal of services. A later rebuild that passes the gate replaces them; if the "
            "change is real, a person releases the town by name with a reason.\n\n"
            f"What to do with this issue: [the runbook]({RUNBOOK}).")
    return {"title": f"Rebuild held: {name} - {why}", "body": body}


def parse_releases(items):
    out, bad = {}, []
    for it in items or []:
        name, sep, why = it.partition("=")
        if not sep or not name.strip() or not why.strip():
            bad.append(it)
        else:
            out[name.strip()] = why.strip()
    return out, bad


def cmd_gate(a):
    releases, bad = parse_releases(a.release)
    if bad:
        print(f"--release takes \"<place>=<why the change is real>\"; no reason given in: {'; '.join(bad)}",
              file=sys.stderr)
        return 2
    for flag, path in (("--published", a.published), ("--outcomes", a.outcomes)):
        if not os.path.isfile(path):
            print(f"{flag} {path!r} is not a file", file=sys.stderr)
            return 2
    prev, cur = load_json(a.published), load_json(a.outcomes)
    register = {}
    if a.register:
        if not os.path.isfile(a.register):
            print(f"--register {a.register!r} is not a file", file=sys.stderr)
            return 2
        register = load_json(a.register, {}) or {}
    for flag, doc in (("--published", prev), ("--outcomes", cur)):
        if not isinstance(doc, dict):
            print(f"{flag}: not an outcomes file (classify's output)", file=sys.stderr)
            return 3
    cur = {k: v for k, v in cur.items() if not k.startswith("_")}
    if not cur:
        print("--outcomes holds no places, so there is nothing to gate", file=sys.stderr)
        return 3
    unknown = sorted(set(releases) - set(cur))
    if unknown:
        print(f"--release names places not in this rebuild: {', '.join(unknown)}", file=sys.stderr)
        return 2
    decisions, held = {}, []
    for name, c in cur.items():
        p = prev.get(name)
        decision, why = gate_place(p, c, a.min_share, register.get(name))
        d = {"decision": decision, "why": why}
        if decision == "hold" and name in releases:
            d.update(decision="publish" if c.get("kind") == "S5" else "none", released=releases[name])
        elif decision == "hold":
            d["issue"] = issue_for(name, p, c, why)
            held.append(name)
        decisions[name] = d
    unused = sorted(n for n in releases if not decisions[n].get("released"))
    if unused:
        print(f"WARNING --release named {', '.join(unused)}, which the gate did not hold", file=sys.stderr)
    out = a.out or os.path.join(os.path.dirname(os.path.abspath(a.outcomes)), "gate.json")
    dump_json({"_gate": {"published": os.path.abspath(a.published), "outcomes": os.path.abspath(a.outcomes),
                         "register": os.path.abspath(a.register) if a.register else None,
                         "minShare": a.min_share}, **decisions}, out)
    tally = Counter(d["decision"] for d in decisions.values())
    print(f"{len(decisions)} places gated -> {out}: " +
          ", ".join(f"{k} {tally[k]}" for k in ("publish", "unchanged", "hold", "none")))
    for name in held:
        print(f"  HOLD {name}: {decisions[name]['why']}")
    for name, d in decisions.items():
        if d.get("released"):
            print(f"  RELEASED {name}: {d['why']} -- {d['released']}")
    return 1 if held else 0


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
              f"centre {c['centre']} census {c['census']} T6 {c['T6']} sanity {c['sanity']} RED {c['RED']} "
              f"colours {c['colours']} numbers {c['numbers']} services {c['services']} roadbox {c['roadbox']} "
              f"other {c['other']}")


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
    r.add_argument("--colours", default=None, help="the colour register (plan C15), passed to each draft")
    r.add_argument("--feed-lacks", default=None, help="the buses the feed lacks, per place (plan C15)")
    r.add_argument("--centres", default=None, help="the towns whose centre a person chose, with the reason")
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
    g = sub.add_parser("gate")
    g.add_argument("--published", required=True, help="the outcomes.json of the builds now published")
    g.add_argument("--outcomes", required=True, help="this rebuild's outcomes.json (classify's output)")
    g.add_argument("--min-share", type=float, default=MIN_SHARE)
    g.add_argument("--register", default=None,
                   help="the colour register as committed before this run (plan C15); without it any "
                        "change to a published route's colour is held")
    g.add_argument("--release", action="append", default=[], metavar="PLACE=WHY",
                   help="publish a held place anyway; repeatable, and the reason is required")
    g.add_argument("--out", default=None, help="default gate.json beside --outcomes")
    a = ap.parse_args(argv)
    return {"run": cmd_run, "classify": cmd_classify, "judge": cmd_judge, "gate": cmd_gate}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
