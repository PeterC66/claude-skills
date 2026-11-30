#!/usr/bin/env python3
"""osm_index.py -- turn one OpenStreetMap extract (.osm.pbf) into the sqlite index
`osm_local.py` answers the drafter's Overpass questions from.

WHY THIS EXISTS (buses-data plan T3a, "Every English town, unattended", 29-30 Nov 2026).
An unattended build that asks public Overpass and Nominatim depends on two volunteer
services that refuse, time out and lag: in T1 and T3 eight first attempts failed on
them, and four parallel builds got silent Nominatim failures that printed an ATCO code
where a place name belongs. Production builds every English town, so it reads one
England extract held on disk instead. This script is the one-off half of that: it
reads the extract once (about a quarter of an hour on the laptop) and writes an index
a build reads in milliseconds. `osm_local.py` is the half a build runs.

WHAT IS KEPT. Every node and every way carrying at least one of KEYS, with ALL of its
tags, its coordinates and, for a way, its node ids and full geometry. Nothing else:
no relations, no untagged nodes, no building that is only a building. `osm_local.py`
refuses any question whose selector does not filter on one of KEYS, because the index
cannot tell "OSM has none" from "the index never kept it" for anything else -- and an
empty answer to an unasked question is the fault overpass_fetch.py was written about.
Adding a key is a one-line edit here plus a rebuild; the index records the KEYS it was
built with and `osm_local.py` reads them from it, not from this file.

COORDINATES are stored as osmium keeps them, integers of 1e-7 degrees, which is also
the precision Overpass prints, so a coordinate survives the round trip exactly.

THE DATA DATE is the extract header's `osmosis_replication_timestamp` (Geofabrik sets
it), stored as `osm_base` and returned by `osm_local.py` as `osm3s.timestamp_osm_base`,
the same field an Overpass reply carries. A difference between a local build and an
Overpass one is explained by that date or it is a fault.

USAGE. Run from anywhere. pyosmium must be importable, and on the laptop it is in the
USER site-packages, so run with `python -E -P` and NOT `python -I` (which switches the
user site off):

    python -E -P osm_index.py --pbf <extract.osm.pbf> --out <index.sqlite>

  <extract.osm.pbf>  the extract, e.g. C:/Buses/osm/england-261128/england-261128.osm.pbf
  <index.sqlite>     where to write the index; it is rebuilt from nothing (a partial
                     index is written to <index.sqlite>.part and renamed only at the end)

Exit 0 on a complete index; 1 if the extract has no data date or too many ways lost
their node locations (see MAX_LOST_WAYS); 2 on bad arguments.
"""
import argparse
import array
import json
import os
import sqlite3
import sys
import time

SCRIPT_VERSION = "1.0"

# The keys an element must carry one of to be indexed. These are every key the
# drafter's four questions select on (draft_town.py's pois_query and feature_query,
# bootstrap_town.py's overpass_features, pull_roads.js's road graph) plus a few the
# landmark rule is likely to want. `natural` (millions of trees), `building` and
# `man_made` are left out on purpose: they would treble the index for no question
# anything asks.
KEYS = ("highway", "railway", "waterway", "amenity", "shop", "leisure", "landuse",
        "tourism", "public_transport", "historic", "place", "healthcare", "aeroway")

# Geofabrik cuts its extracts with complete ways, so a way whose nodes are missing
# should be rare; many means the location cache never saw the nodes, which is a
# fault in this script (e.g. a filter run before the cache), not in the data.
MAX_LOST_WAYS = 0.001
BATCH = 50_000


# ---- the table layout, shared with osm_local.py's reader and the tests' fixtures
def create_schema(con):
    con.executescript("""
        PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE nodes (id INTEGER PRIMARY KEY, lat INTEGER, lon INTEGER, tags TEXT);
        CREATE TABLE ways (id INTEGER PRIMARY KEY, tags TEXT, nodes BLOB, coords BLOB,
                           minlat INTEGER, minlon INTEGER, maxlat INTEGER, maxlon INTEGER);
        CREATE VIRTUAL TABLE node_rt USING rtree(id, minlat, maxlat, minlon, maxlon);
        CREATE VIRTUAL TABLE way_rt USING rtree(id, minlat, maxlat, minlon, maxlon);
    """)


def node_row(osm_id, lat_e7, lon_e7, tags):
    """One node, its coordinates in 1e-7 degrees as osmium holds them."""
    return (osm_id, lat_e7, lon_e7, json.dumps(tags, ensure_ascii=False))


def way_row(osm_id, tags, node_ids, latlon_e7):
    """One way: `node_ids` an array('q'), `latlon_e7` an array('i') of lat, lon, lat, lon..."""
    lats, lons = latlon_e7[0::2], latlon_e7[1::2]
    return (osm_id, json.dumps(tags, ensure_ascii=False), node_ids.tobytes(), latlon_e7.tobytes(),
            min(lats), min(lons), max(lats), max(lons))


def insert(con, nodes, ways):
    if nodes:
        con.executemany("INSERT INTO nodes VALUES (?,?,?,?)", nodes)
        con.executemany("INSERT INTO node_rt VALUES (?,?,?,?,?)",
                        [(i, la / 1e7, la / 1e7, lo / 1e7, lo / 1e7) for i, la, lo, _ in nodes])
    if ways:
        con.executemany("INSERT INTO ways VALUES (?,?,?,?,?,?,?,?)", ways)
        con.executemany("INSERT INTO way_rt VALUES (?,?,?,?,?)",
                        [(w[0], w[4] / 1e7, w[6] / 1e7, w[5] / 1e7, w[7] / 1e7) for w in ways])
    con.commit()


def write_meta(con, meta):
    con.executemany("INSERT INTO meta VALUES (?,?)", list(meta.items()))
    con.commit()


def build(pbf, out, log=sys.stderr):
    import osmium   # lazily: osm_local.py and the tests need only the stdlib

    header = osmium.io.Reader(pbf, osmium.osm.osm_entity_bits.NOTHING).header()
    base = header.get("osmosis_replication_timestamp") or ""
    if not base:
        log.write(f"{pbf}: the header carries no osmosis_replication_timestamp, so a build "
                  f"from it could not say what date its data is. Refused.\n")
        return 1

    part = out + ".part"
    if os.path.exists(part):
        os.remove(part)
    con = sqlite3.connect(part)
    create_schema(con)

    t0 = time.time()
    nodes, ways, lost = [], [], 0
    n_nodes = n_ways = 0

    def flush():
        nonlocal nodes, ways
        insert(con, nodes, ways)
        nodes, ways = [], []

    fp = (osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY)
          .with_locations("sparse_mem_array")
          .with_filter(osmium.filter.KeyFilter(*KEYS)))
    for obj in fp:
        tags = {t.k: t.v for t in obj.tags}
        if obj.is_node():
            loc = obj.location
            if not loc.valid():
                continue
            nodes.append(node_row(obj.id, loc.y, loc.x, tags))
            n_nodes += 1
        elif obj.is_way():
            ids, xy, ok = array.array("q"), array.array("i"), True
            for nr in obj.nodes:
                if not nr.location.valid():
                    ok = False
                    break
                ids.append(nr.ref)
                xy.append(nr.location.y)
                xy.append(nr.location.x)
            if not ok or len(ids) == 0:
                lost += 1
                continue
            ways.append(way_row(obj.id, tags, ids, xy))
            n_ways += 1
        if len(nodes) + len(ways) >= BATCH:
            flush()
            if (n_nodes + n_ways) % 1_000_000 < BATCH:
                log.write(f"  {n_nodes:,} nodes, {n_ways:,} ways, {lost:,} ways lost, "
                          f"{time.time() - t0:.0f} s\n")
    flush()

    share = lost / max(1, n_ways + lost)
    meta = {
        "script": "osm_index.py", "scriptVersion": SCRIPT_VERSION,
        "source": os.path.basename(pbf), "sourceBytes": str(os.path.getsize(pbf)),
        "osm_base": base, "keys": json.dumps(list(KEYS)),
        "nodes": str(n_nodes), "ways": str(n_ways), "waysLost": str(lost),
        "built": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "seconds": str(round(time.time() - t0)),
    }
    write_meta(con, meta)
    con.close()
    log.write(f"{os.path.basename(pbf)} (data of {base}): {n_nodes:,} nodes, {n_ways:,} ways kept, "
              f"{lost:,} ways lost for want of node locations ({share:.4%}), "
              f"{time.time() - t0:.0f} s\n")
    if share > MAX_LOST_WAYS:
        log.write(f"REFUSED: {share:.4%} of ways lost their node locations, over the "
                  f"{MAX_LOST_WAYS:.1%} this script accepts; {part} is left for inspection.\n")
        return 1
    if os.path.exists(out):
        os.remove(out)
    os.replace(part, out)
    log.write(f"wrote {out}\n")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pbf", required=True, help="the .osm.pbf extract to index")
    ap.add_argument("--out", required=True, help="the sqlite index to write")
    a = ap.parse_args(argv)
    if not os.path.isfile(a.pbf):
        sys.stderr.write(f"no such extract: {a.pbf}\n")
        return 2
    return build(a.pbf, a.out)


if __name__ == "__main__":
    sys.exit(main())
