#!/usr/bin/env python3
"""national_feed_build.py -- one bus database per BODS feed version, for the whole of England.

Moved into the engine from the buses-data trial harness (`Development Docs/phase1-zero-touch_2026-11-28/
stream_build.py`) as stage B of the buses-data plan "Every English town, unattended" ("What running the
samples taught, 30 November"). Every sample of that trial built its own database from the same feed for
its own list of ATCO areas -- 13 to 14 GB and 18 to 43 minutes each, about 56 GB on the disk by
30 November -- and the area list saved little, since 36 to 41 areas already kept about 1.1 million trips.
This builds ONE database per feed version and every build points at it with `draft_town.py --db`; it is
also what the national run needs, and it ends the one-region-per-town fault at a county border.

WHAT IT KEEPS. Every trip in the feed, with its full chain, except a trip whose every stop is in a
NATIONAL ATCO area (9xx: 910 rail, 920 air, 930 ferry, 940 tram and metro), which no bus map draws and
which every trial sample's area list left out. So the database is a superset of every sample's: a trip
a sample kept is kept here. The tables, columns and indexes are the engine's own (gtfs_build.TABLES and
its index list) plus the `trips(trip_id)` index, which gtfs_build.py does not make and without which a
per-stop lookup scans every trip -- a build took over ten minutes instead of seconds (T4's false start,
30 November 2026). That index was written into the trial's recipe as a step to type, and every later root
copied a builder without it; here it is part of the build, so there is no step to remember.

HOW. The feed zip is read in three streaming passes (which trips to keep; the trips and their stop_times;
then routes, agency, calendar, calendar_dates, stops and shapes for those trips), never loaded whole --
gtfs_build.py's load-then-filter route needs 13 GB of text and about two hours on the laptop.

WHERE IT WRITES. `<root>/<feed_version>/bus.sqlite` and `<root>/<feed_version>/feed_info.json`, the
feed's own feed_info.txt plus the counts, size, time and builder. The database is written as
`bus.sqlite.partial` and renamed only when complete, so a database at the final path is a whole one. A
feed version already built is refused, not rebuilt (exit 1, naming the path to point builds at):
one database per feed version is the point. `--force` rebuilds it.

Run from any folder; every argument is a path you choose, and there are no other placeholders:

    python -I national_feed_build.py --zip <all_gtfs.zip> --root <databases folder>

  <all_gtfs.zip>       BODS's national GTFS download (https://data.bus-data.dft.gov.uk/timetable/download/
                       gtfs-file/all/), one feed version
  <databases folder>   where the per-version folders live; on the laptop C:/Buses/bods, beside
                       C:/Buses/osm and C:/Buses/ons, the other national inputs

Exit 0 built (the last line printed is the database's path), 1 refused or failed, 2 bad arguments.
"""
import argparse
import csv
import io
import json
import os
import sqlite3
import sys
import time
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gtfs_build import TABLES  # noqa: E402  the engine's own column lists

DB_NAME = "bus.sqlite"
INFO_NAME = "feed_info.json"
# National ATCO areas: a trip calling only at these is not a bus a map draws.
NATIONAL_AREA = "9"
INDEXES = [
    "CREATE INDEX ix_st_stop ON stop_times(stop_id)", "CREATE INDEX ix_st_trip ON stop_times(trip_id)",
    "CREATE INDEX ix_trips_route ON trips(route_id)", "CREATE INDEX ix_trips_shape ON trips(shape_id)",
    "CREATE INDEX ix_trips_svc ON trips(service_id)", "CREATE INDEX ix_shapes_id ON shapes(shape_id)",
    "CREATE INDEX ix_stops_id ON stops(stop_id)", "CREATE INDEX ix_routes_id ON routes(route_id)",
    "CREATE INDEX ix_cal_svc ON calendar(service_id)",
    # Not in gtfs_build.py's list; see the module docstring.
    "CREATE INDEX ix_trips_id ON trips(trip_id)",
]


def _rows(zf, name):
    with zf.open(name) as raw:
        rd = csv.reader(io.TextIOWrapper(raw, encoding="utf-8-sig"))
        yield next(rd)
        yield from rd


def feed_info(zf):
    """The feed's own feed_info.txt as a dict ({} if it has none)."""
    try:
        with zf.open("feed_info.txt") as raw:
            return next(csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig")), {}) or {}
    except KeyError:
        return {}


def db_path(root, version):
    return os.path.join(root, version, DB_NAME)


def build(zip_path, root, force=False, log=print):
    """Build <root>/<feed_version>/bus.sqlite from the feed zip; returns its path.
    Raises FileExistsError when that version is already built and force is False."""
    t0 = time.time()
    zf = zipfile.ZipFile(zip_path)
    info = feed_info(zf)
    version = (info.get("feed_version") or "").strip()
    if not version:
        raise ValueError(f"{zip_path}: feed_info.txt has no feed_version, so the database has no name")
    out_dir = os.path.join(root, version)
    final = os.path.join(out_dir, DB_NAME)
    if os.path.exists(final) and not force:
        raise FileExistsError(final)
    os.makedirs(out_dir, exist_ok=True)
    part = final + ".partial"
    if os.path.exists(part):
        os.remove(part)

    # pass 1: which trips call at a stop outside the national areas
    it = _rows(zf, "stop_times.txt")
    hdr = next(it)
    ti, si = hdr.index("trip_id"), hdr.index("stop_id")
    keep, seen = set(), set()
    for r in it:
        seen.add(r[ti])
        if not r[si].startswith(NATIONAL_AREA):
            keep.add(r[ti])
    national_only = len(seen) - len(keep)
    del seen
    log(f"trips kept: {len(keep)}, dropped as national-area only: {national_only} ({round(time.time() - t0)}s)")

    con = sqlite3.connect(part)
    con.execute("PRAGMA journal_mode=OFF")
    con.execute("PRAGMA synchronous=OFF")
    for tbl, cols in TABLES.items():
        con.execute(f"CREATE TABLE {tbl} ({','.join(c + ' TEXT' for c in cols)})")

    def load(tbl, pred):
        cols = TABLES[tbl]
        try:
            it = _rows(zf, tbl + ".txt")
        except KeyError:
            log(f"{tbl}: not in the feed")
            return
        hdr = next(it)
        idx = [hdr.index(c) if c in hdr else None for c in cols]
        ins = f"INSERT INTO {tbl} VALUES ({','.join('?' * len(cols))})"
        batch, n = [], 0
        for r in it:
            rec = tuple(r[i] if (i is not None and i < len(r)) else None for i in idx)
            if pred(rec):
                batch.append(rec)
                n += 1
                if len(batch) >= 50000:
                    con.executemany(ins, batch)
                    batch = []
        if batch:
            con.executemany(ins, batch)
        con.commit()
        log(f"{tbl}: {n} ({round(time.time() - t0)}s)")

    # gtfs_build.TABLES column order: trips (route_id, service_id, trip_id, ...), stop_times (trip_id, ...)
    load("trips", lambda r: r[2] in keep)
    trips = con.execute("SELECT route_id, service_id, shape_id FROM trips").fetchall()
    route_ids = {t[0] for t in trips}
    svc = {t[1] for t in trips}
    shape_ids = {t[2] for t in trips if t[2]}
    del trips
    load("stop_times", lambda r: r[0] in keep)
    stop_ids = {x[0] for x in con.execute("SELECT DISTINCT stop_id FROM stop_times")}
    load("routes", lambda r: r[0] in route_ids)
    agency_ids = {x[0] for x in con.execute("SELECT DISTINCT agency_id FROM routes")}
    load("agency", lambda r: r[0] in agency_ids)
    load("calendar", lambda r: r[0] in svc)
    load("calendar_dates", lambda r: r[0] in svc)
    load("stops", lambda r: r[0] in stop_ids)
    load("shapes", lambda r: r[0] in shape_ids)
    for stmt in INDEXES:
        con.execute(stmt)
    con.commit()
    counts = {tb: con.execute(f"SELECT COUNT(*) FROM {tb}").fetchone()[0] for tb in TABLES}
    con.close()
    if os.path.exists(final):
        os.remove(final)
    os.replace(part, final)
    side = {"built": time.strftime("%Y-%m-%d %H:%M"), "seconds": round(time.time() - t0),
            "source_zip": os.path.basename(zip_path), "feed_info": info,
            "rule": "every trip with its full chain, except one calling only at national (9xx) ATCO areas",
            "dropped_national_only_trips": national_only, "counts": counts,
            "size_mb": round(os.path.getsize(final) / 1e6, 1), "builder": "make-bus-leaflet national_feed_build.py"}
    with open(os.path.join(out_dir, INFO_NAME), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(side, fh, indent=1)
        fh.write("\n")
    log(f"counts: {counts} size MB: {side['size_mb']} in {side['seconds']} s")
    return final


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--zip", required=True, help="BODS's national GTFS zip, one feed version")
    ap.add_argument("--root", required=True, help="the folder that holds one sub-folder per feed version")
    ap.add_argument("--force", action="store_true", help="rebuild a feed version that is already built")
    a = ap.parse_args(argv)
    if not os.path.isfile(a.zip):
        print(f"--zip {a.zip!r} is not a file", file=sys.stderr)
        return 2
    try:
        path = build(a.zip, a.root, a.force, log=lambda m: print(m, flush=True))
    except FileExistsError as e:
        print(f"REFUSED: feed version already built at {e.args[0]} -- point builds at it, or pass --force",
              file=sys.stderr)
        return 1
    except (ValueError, KeyError) as e:
        print(f"FAILED: {e}", file=sys.stderr)
        return 1
    print(path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
