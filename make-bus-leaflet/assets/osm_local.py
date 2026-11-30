#!/usr/bin/env python3
"""osm_local.py -- answer an Overpass question from the local OpenStreetMap index, in
Overpass's own JSON, or refuse it. Never the network.

WHY (buses-data plan T3a). A build production runs must depend on neither public
Overpass nor Nominatim. `osm_index.py` turns one England extract into a sqlite index;
this module reads it. `overpass_fetch.use_local(<index>)` routes every Overpass
question the Python half asks through `fetch()` here, and `pull_roads.js --from-json`
reads an answer this module wrote, so the drafter's four questions are asked in the
SAME Overpass QL whichever way they are answered. That is the point of interpreting
the query rather than writing four new functions: a difference between a local build
and an Overpass one can then only be the data, and the data date says which.

THE SUBSET, and anything outside it is refused with LocalQueryUnsupported, never
answered approximately:

  settings   [out:json] [timeout:N] [maxsize:N]
  selectors  node / way, each followed by filters:
               ["k"="v"]  ["k"!="v"]  ["k"~"re"]  ["k"!~"re"]  ["k"]  [!"k"]
               (keys and values quoted or bare; `,i` after a regex for case-blind)
               (s,w,n,e)  -- a bounding box
               (id:1,2,3) or (123)  -- element ids
  union      ( selector; selector; ... );
  output     out [ids|tags|body] [geom|center] [N];

Each selector must filter on a tag key the index KEPT (its meta `keys`) or name ids:
the index holds only elements carrying one of those keys, so for any other key it
cannot tell "none" from "never kept". An id it does not hold is refused for the same
reason.

SEMANTICS copied from Overpass, each checked against saved Overpass answers in the
test: a node is in a box when it lies inside it (edges included); a way is in a box
when one of its segments touches the box, even with no node inside; output is
sorted by type (nodes, then ways) then id, as Overpass's default `asc` is, and `N`
keeps the first N; a way's `center` is the centre of its bounding box; `out geom`
gives a way `bounds`, `nodes` and `geometry`; nodes carry `lat`/`lon` unless the
verbosity is `ids` or `tags` without a geometry modifier.

The reply's `osm3s.timestamp_osm_base` is the extract's data date, so a caller that
checks a data date (overpass_fetch's `not_before`) checks it here too. The reply also
carries `query`, the question it answers, which `pull_roads.js --from-json` uses to
refuse an answer to some other question.

CLI, from anywhere, for a Node caller or a person:

    python -I osm_local.py --osm-db <index.sqlite> --query-file <q.txt> --out <answer.json>

  <index.sqlite>  the index osm_index.py wrote
  <q.txt>         a file holding one Overpass QL query
  <answer.json>   where the Overpass-shaped answer is written

Exit 0 with an answer, 1 when the query is refused or the index is unreadable.
"""
import argparse
import array
import json
import os
import re
import sqlite3
import sys

COPYRIGHT = ("The data included in this document is from www.openstreetmap.org. "
             "The data is made available under ODbL.")


class LocalQueryUnsupported(RuntimeError):
    """The question is outside what the index can answer truthfully."""


class LocalIndexError(RuntimeError):
    """The index is missing or not one osm_index.py wrote."""


# ------------------------------------------------------------------ the index
class Index:
    def __init__(self, path):
        if not path or not os.path.isfile(path):
            raise LocalIndexError(f"no OSM index at {path!r} (build one with osm_index.py)")
        self.path = path
        self.con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            self.meta = dict(self.con.execute("SELECT key, value FROM meta"))
        except sqlite3.Error as exc:
            raise LocalIndexError(f"{path} is not an osm_index.py index: {exc}")
        if not self.meta.get("osm_base"):
            raise LocalIndexError(f"{path} carries no data date (meta osm_base)")
        self.base = self.meta["osm_base"]
        self.keys = set(json.loads(self.meta.get("keys", "[]")))
        self.source = self.meta.get("source", os.path.basename(path))

    def nodes_in(self, s, w, n, e):
        rows = self.con.execute(
            "SELECT nodes.id, lat, lon, tags FROM node_rt JOIN nodes ON nodes.id = node_rt.id "
            "WHERE node_rt.minlat <= ? AND node_rt.maxlat >= ? AND node_rt.minlon <= ? AND node_rt.maxlon >= ?",
            (n, s, e, w))
        for i, la, lo, tags in rows:
            if s <= la / 1e7 <= n and w <= lo / 1e7 <= e:      # the rtree rounds outward
                yield ("node", i, la, lo, tags)

    def ways_in(self, s, w, n, e):
        rows = self.con.execute(
            "SELECT ways.id, tags, nodes, coords FROM way_rt JOIN ways ON ways.id = way_rt.id "
            "WHERE way_rt.minlat <= ? AND way_rt.maxlat >= ? AND way_rt.minlon <= ? AND way_rt.maxlon >= ?",
            (n, s, e, w))
        for i, tags, nb, cb in rows:
            xy = array.array("i"); xy.frombytes(cb)
            if way_touches_box(xy, s, w, n, e):
                yield ("way", i, tags, nb, xy)

    def node_by_id(self, i):
        r = self.con.execute("SELECT id, lat, lon, tags FROM nodes WHERE id = ?", (i,)).fetchone()
        if r is None:
            raise LocalQueryUnsupported(f"node {i} is not in the index (it carries none of the kept keys)")
        return ("node", r[0], r[1], r[2], r[3])

    def way_by_id(self, i):
        r = self.con.execute("SELECT id, tags, nodes, coords FROM ways WHERE id = ?", (i,)).fetchone()
        if r is None:
            raise LocalQueryUnsupported(f"way {i} is not in the index (it carries none of the kept keys)")
        xy = array.array("i"); xy.frombytes(r[3])
        return ("way", r[0], r[1], r[2], xy)


def _seg_touches(x1, y1, x2, y2, s, w, n, e):
    """Liang-Barsky: does the segment (lat,lon)->(lat,lon) meet the closed box?"""
    t0, t1 = 0.0, 1.0
    dx, dy = x2 - x1, y2 - y1
    for p, q in ((-dx, x1 - s), (dx, n - x1), (-dy, y1 - w), (dy, e - y1)):
        if p == 0:
            if q < 0:
                return False
        else:
            t = q / p
            if p < 0:
                if t > t1:
                    return False
                t0 = max(t0, t)
            else:
                if t < t0:
                    return False
                t1 = min(t1, t)
    return True


def way_touches_box(xy, s, w, n, e):
    pts = [(xy[k] / 1e7, xy[k + 1] / 1e7) for k in range(0, len(xy), 2)]
    for la, lo in pts:
        if s <= la <= n and w <= lo <= e:
            return True
    return any(_seg_touches(a[0], a[1], b[0], b[1], s, w, n, e) for a, b in zip(pts, pts[1:]))


# ----------------------------------------------------------------- the parser
_TOKEN = re.compile(r"""
    \s*(?:
      (?P<str>"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')
    | (?P<num>-?\d+(?:\.\d+)?)
    | (?P<word>[A-Za-z_][A-Za-z0-9_:.\-]*)
    | (?P<op>!~|!=|[\[\]();,=~!:])
    )""", re.X)


def _tokens(q):
    q = re.sub(r"/\*.*?\*/", " ", q, flags=re.S)
    q = re.sub(r"(?m)^\s*//.*$", " ", q)
    pos, out = 0, []
    while pos < len(q):
        if q[pos:].strip() == "":
            break
        m = _TOKEN.match(q, pos)
        if not m or m.end() == pos:
            raise LocalQueryUnsupported(f"cannot read the query at: {q[pos:pos + 30]!r}")
        pos = m.end()
        for kind in ("str", "num", "word", "op"):
            if m.group(kind) is not None:
                v = m.group(kind)
                if kind == "str":
                    v = re.sub(r"\\(.)", r"\1", v[1:-1])
                out.append((kind, v))
                break
    return out


class _P:
    def __init__(self, toks):
        self.t, self.i = toks, 0

    def peek(self, k=0):
        return self.t[self.i + k] if self.i + k < len(self.t) else (None, None)

    def take(self, value=None):
        tok = self.peek()
        if tok[0] is None or (value is not None and tok[1] != value):
            raise LocalQueryUnsupported(f"expected {value!r}, found {tok[1]!r}")
        self.i += 1
        return tok

    def at(self, value):
        return self.peek()[1] == value and self.peek()[0] in ("op", "word")


def parse(query):
    """-> (selectors, out) where selectors is a list of dicts and out a dict."""
    p = _P(_tokens(query))
    while p.at("["):                                   # settings
        p.take("[")
        name = p.take()[1]
        if ":" in name:                                # "out:json" reads as one word
            name, val = name.split(":", 1)
        else:
            p.take(":")
            val = p.take()[1]
        p.take("]")
        if name == "out" and val != "json":
            raise LocalQueryUnsupported(f"only [out:json] is answered, not [out:{val}]")
        if name not in ("out", "timeout", "maxsize"):
            raise LocalQueryUnsupported(f"setting [{name}:...] is not supported")
    if p.at(";"):
        p.take(";")
    selectors, out = None, None
    while p.peek()[0] is not None:
        if p.at("("):
            p.take("(")
            sel = []
            while not p.at(")"):
                sel.append(_selector(p))
                p.take(";")
            p.take(")")
            p.take(";")
            selectors = sel
        elif p.at("out"):
            out = _out(p)
            break
        elif p.peek()[1] in ("node", "way"):
            selectors = [_selector(p)]
            p.take(";")
        else:
            raise LocalQueryUnsupported(f"statement {p.peek()[1]!r} is not supported")
    if p.peek()[0] is not None:
        raise LocalQueryUnsupported("only one out statement, last, is supported")
    if selectors is None or out is None:
        raise LocalQueryUnsupported("a query needs a selector and an out statement")
    return selectors, out


def _selector(p):
    kind = p.take()[1]
    if kind not in ("node", "way"):
        raise LocalQueryUnsupported(f"selector {kind!r} is not supported (node and way only)")
    sel = {"type": kind, "tags": [], "bbox": None, "ids": None}
    while p.at("[") or p.at("("):
        if p.at("["):
            p.take("[")
            neg = False
            if p.at("!"):
                p.take("!"); neg = True
            if p.at("~"):
                raise LocalQueryUnsupported("a regex on the KEY is not supported")
            key = p.take()[1]
            if p.at("]"):
                p.take("]")
                sel["tags"].append((key, "!has" if neg else "has", None, 0))
                continue
            if neg:
                raise LocalQueryUnsupported("[!k...] takes no value")
            op = p.take()[1]
            if op not in ("=", "!=", "~", "!~"):
                raise LocalQueryUnsupported(f"tag operator {op!r} is not supported")
            val = p.take()[1]
            flags = 0
            if p.at(","):
                p.take(",")
                if p.take()[1] != "i":
                    raise LocalQueryUnsupported("only the ,i regex flag is supported")
                flags = re.I
            p.take("]")
            sel["tags"].append((key, op, val, flags))
        else:
            p.take("(")
            first = p.peek()[1] or ""
            if first == "id" or first.startswith("id:"):
                p.take()
                if first == "id":
                    p.take(":")
                    ids = [int(p.take()[1])]
                else:                                  # "id:2" reads as one word
                    ids = [int(first[3:] or p.take()[1])]
                while p.at(","):
                    p.take(","); ids.append(int(p.take()[1]))
                sel["ids"] = ids
            else:
                nums = [float(p.take()[1])]
                while p.at(","):
                    p.take(","); nums.append(float(p.take()[1]))
                if len(nums) == 4:
                    # Overpass holds coordinates as integers of 1e-7 degrees and rounds the
                    # box onto that grid before it compares: Wroughton's road box began at
                    # 51.46570013, a way's last node sat at 51.4657001, and Overpass returned
                    # the way (T3a, 30 Nov 2026). So the box is rounded here the same way.
                    sel["bbox"] = tuple(round(v, 7) for v in nums)
                elif len(nums) == 1 and nums[0] == int(nums[0]):
                    sel["ids"] = [int(nums[0])]
                else:
                    raise LocalQueryUnsupported(f"filter ({nums}) is not a bbox or an id")
            p.take(")")
    return sel


def _out(p):
    p.take("out")
    out = {"verbosity": "body", "geom": None, "limit": None}
    while not p.at(";"):
        kind, v = p.take()
        if kind == "num":
            out["limit"] = int(v)
        elif v in ("ids", "tags", "body"):
            out["verbosity"] = v
        elif v in ("geom", "center"):
            out["geom"] = v
        elif v == "asc":
            pass
        else:
            raise LocalQueryUnsupported(f"out modifier {v!r} is not supported")
    p.take(";")
    return out


# ------------------------------------------------------------------ the answer
def _tag_match(tags, filters):
    for key, op, val, flags in filters:
        have = tags.get(key)
        if op == "has":
            ok = have is not None
        elif op == "!has":
            ok = have is None
        elif op == "=":
            ok = have == val
        elif op == "!=":
            ok = have != val
        elif op == "~":
            ok = have is not None and re.search(val, have, flags) is not None
        else:                                           # !~
            ok = have is None or re.search(val, have, flags) is None
        if not ok:
            return False
    return True


def _select(idx, sel):
    positive = [k for k, op, _v, _f in sel["tags"] if op in ("has", "=", "~")]
    if sel["ids"] is None and not any(k in idx.keys for k in positive):
        raise LocalQueryUnsupported(
            f"{sel['type']} selector filters on {positive or 'no key'}, none of which the index "
            f"kept ({sorted(idx.keys)}); it cannot tell 'none' from 'never kept'")
    if sel["ids"] is not None:
        get = idx.node_by_id if sel["type"] == "node" else idx.way_by_id
        cands = [get(i) for i in sel["ids"]]
        if sel["bbox"]:
            s, w, n, e = sel["bbox"]
            cands = [c for c in cands
                     if (c[0] == "node" and s <= c[2] / 1e7 <= n and w <= c[3] / 1e7 <= e)
                     or (c[0] == "way" and way_touches_box(c[4], s, w, n, e))]
    elif sel["bbox"]:
        cands = (idx.nodes_in if sel["type"] == "node" else idx.ways_in)(*sel["bbox"])
    else:
        raise LocalQueryUnsupported("a selector with no bbox and no ids would read the whole country")
    for c in cands:
        tags = json.loads(c[4] if c[0] == "node" else c[2])
        if _tag_match(tags, sel["tags"]):
            yield c, tags


def _c(v):
    return round(v / 1e7, 7)


def _centre(minlat, maxlat, minlon, maxlon):
    """A way's `center` as Overpass prints it, to the last digit.

    Overpass halves its bounds in floating point and prints seven decimals, and it
    holds a latitude as an unsigned integer offset by 91 degrees, so the halving's
    rounding falls where that representation puts it. Measured on 30 Nov 2026 over
    every way centre in the one-box run's saved answers (1,492 ways, thirty towns):
    integer halving matched 1,043, this matches all but one, and that one is a way
    whose node moved after the extract was cut."""
    lat = ((minlat + 910000000) / 1e7 - 91.0 + (maxlat + 910000000) / 1e7 - 91.0) / 2
    lon = (minlon / 1e7 + maxlon / 1e7) / 2
    return {"lat": float(f"{lat:.7f}"), "lon": float(f"{lon:.7f}")}


def _element(c, tags, out):
    el = {"type": c[0], "id": c[1]}
    verb, geom = out["verbosity"], out["geom"]
    if c[0] == "node":
        if verb == "body" or geom:
            el["lat"], el["lon"] = _c(c[2]), _c(c[3])
    else:
        xy = c[4]
        lats, lons = xy[0::2], xy[1::2]
        if geom == "center":
            el["center"] = _centre(min(lats), max(lats), min(lons), max(lons))
        elif geom == "geom":
            el["bounds"] = {"minlat": _c(min(lats)), "minlon": _c(min(lons)),
                            "maxlat": _c(max(lats)), "maxlon": _c(max(lons))}
        if verb == "body":
            ids = array.array("q"); ids.frombytes(c[3])
            el["nodes"] = list(ids)
        if geom == "geom":
            el["geometry"] = [{"lat": _c(la), "lon": _c(lo)} for la, lo in zip(lats, lons)]
    if verb != "ids" and tags:
        el["tags"] = tags
    return el


_INDEXES = {}


def open_index(path):
    path = os.path.abspath(path)
    if path not in _INDEXES:
        _INDEXES[path] = Index(path)
    return _INDEXES[path]


def fetch(query, osm_db, not_before=None, source=None, label="osm_local", log=None):
    """Answer `query` from the index at `osm_db`, as overpass_fetch.fetch would from a host.

    Raises LocalQueryUnsupported for a question outside the subset, LocalIndexError for
    a bad index, and LocalQueryUnsupported too when the index's data is older than
    `not_before` -- a stale answer is refused here exactly as overpass_fetch refuses one."""
    log = log or sys.stderr
    idx = open_index(osm_db)
    if not_before and idx.base < not_before:
        raise LocalQueryUnsupported(f"{label}: the index's data is of {idx.base}, older than {not_before}")
    selectors, out = parse(query)
    seen = {}
    for sel in selectors:
        for c, tags in _select(idx, sel):
            seen[(c[0], c[1])] = (c, tags)
    order = sorted(seen, key=lambda k: (0 if k[0] == "node" else 1, k[1]))
    if out["limit"] is not None:
        order = order[:out["limit"]]
    elements = [_element(*seen[k], out) for k in order]
    log.write(f"{label}: {len(elements)} elements (local index {idx.source}, data of {idx.base})\n")
    if isinstance(source, dict):
        source.update(host="local:" + idx.source, osmBase=idx.base)
    return {"version": 0.6, "generator": f"osm_local.py ({idx.source})",
            "osm3s": {"timestamp_osm_base": idx.base, "copyright": COPYRIGHT},
            "query": query, "elements": elements}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--osm-db", required=True)
    ap.add_argument("--query-file", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--label", default=None)
    a = ap.parse_args(argv)
    try:
        q = open(a.query_file, encoding="utf-8").read()
        d = fetch(q, a.osm_db, label=a.label or os.path.basename(a.out))
    except (LocalQueryUnsupported, LocalIndexError, OSError) as exc:
        sys.stderr.write(f"osm_local: REFUSED: {exc}\n")
        return 1
    with open(a.out, "w", encoding="utf-8") as fh:
        json.dump(d, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
