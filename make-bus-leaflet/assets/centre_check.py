#!/usr/bin/env python3
"""centre_check.py -- a place's centre from its name, with the ONS built-up-area centroid checked against it.

Moved into the engine from the buses-data trial harness (`Development Docs/phase1-zero-touch_2026-11-28/
centre_from_name.py`, T2 and the fifth sample's fixes) as stage B of the buses-data plan "Every English
town, unattended", so that `draft_town.py --ons LAT,LON` runs it itself and the catalogue runs the rule
the samples were judged on, not a copy of it. It gives the same answer as the trial's script on all 270
places of the five samples (the parity run is recorded beside that script, `centre_parity.json`).

WHY. An unattended build is given each place's ONS centroid. Where the built-up area takes in a second
settlement the centroid lies in that settlement: Bedlington's is at Bedlington Station, 1.69 km from the
Market Place; Folkestone's is at Shorncliffe, 2.3 km west of the Town Hall. The anchor is looked for
within half the radius of the centre it is given (bootstrap_town.pick_anchor), so a wrong centre is a
wrong sheet.

The name is checked through the NaPTAN register (no Nominatim):

  1. The place's OWN locality is the NPTG locality whose name is the place's name, or
     "<name> Town Centre" / "<name> City Centre" / "<name> Centre"; where several share the
     name, a "Town Centre" child is preferred, then the one nearest the ONS point. Its name
     centre is the median of its active stops' positions. A locality of the name counts as
     the place's own only when it is IN THE PLACE'S DISTRICT (the ONS index's district of the
     indexed place nearest its stops) and within MAX_MOVE_KM of the ONS point. Before the
     fifth sample (30 November 2026) any locality of the name would do: Hardwick in West
     Oxfordshire, whose ONS point lies in Hardwick-with-Yelford near Witney, was moved 36.5 km
     to the Hardwick estate in Banbury (Cherwell), and the fourth sample published a clean
     sheet of the wrong place.
  2. The ONS point AGREES with the name when at least AGREE_OF_FIVE of the five active stops
     nearest it are in a locality of the place's name. Then the ONS point is kept.
  3. Otherwise the ONS point is in a different locality (a child, a neighbour). It is replaced
     by the name centre only when that lies more than MOVE_KM away; nearer than that the
     anchor search (radius/2 = 0.8 km at the default 1.6 km radius) already reaches the
     name's own stops, and moving would only trade one approximation for another.
  4. With no locality of the name at all, the ONS point is kept and the answer says so. With
     localities of the name but none in the district and within MAX_MOVE_KM, while the ONS
     point is in another locality, the place is REFUSED: the name points somewhere else, and
     a sheet of somewhere else is false where no sheet is only missing.
  5. A LARGE PLACE IS CENTRED WHERE ITS BUSES MEET. A locality whose stops spread further than
     SPREAD_KM (the distance within which 80% of its stops lie from their median) and which
     has LARGE_STOPS stops or more is a town larger than the drawn circle, and the centroid of
     its built-up area can fall anywhere in it: Nuneaton's lies on the north-east fringe,
     3.0 km from the bus station, and agreed with the name because Nuneaton's NaPTAN locality
     is the whole town, so the fourth sample drew a five-route map round Callendar Farm. For
     such a place the centre is the engine's own anchor rule (bootstrap_town.pick_anchor: the
     stand group with the most routes, a named bus station preferred) run over the locality's
     stops, when that lies more than HUB_MOVE_KM from the centre chosen above, beyond the
     reach of the build's own anchor search. That needs the bus database; without it a large
     place is reported and its centre left as it was. Both lines were read off the 210 places
     of the first four samples: nine localities spread past 1.6 km, and the five with 100
     stops or more are towns (Nuneaton 341, Aylesbury 262, Dartford 169, Durham 121,
     Birkenhead 105), while the other four are parishes of 13 to 31 stops strung along their
     roads (West Hanningfield, Frant, Steyning, Castleside), where the busiest stand could be
     any stop on the main road.

  6. A NAME SPELT ANOTHER WAY. NaPTAN writes "Newcastle Under Lyme" and "Kings Lynn" where ONS
     writes "Newcastle-under-Lyme" and "King's Lynn". When no locality has the name exactly, or
     none that has it is usable (rule 4 would refuse), the name is looked for again ignoring
     apostrophes, hyphens and full stops. A locality found that way counts only when it is KNOWN
     to be in the district, within MAX_MOVE_KM, and has PLAIN_STOPS stops or more; with none, the
     exact answer stands. The stop line was drawn from the seven towns of the 7,101-row list
     that the looser match changes (feed 20261127_042338, 16 December 2026): it keeps
     Newcastle-under-Lyme, King's Lynn, Newton-le-Willows and Stanford-le-Hope, and shuts out
     Newark-on-Trent, whose match is a stray two-stop locality (the town is filed as "Newark"),
     Byard's Leap and Bishop's Green.
  7. A CENTRE CHOSEN BY HAND. resolve_town() puts a person's point in place of the rule's answer,
     for the few towns the rule gets wrong. draft_town.py (--centres) and busmaps' town count both
     call it, so the count and the build cannot use different points.
  8. EVERY OTHER PLACE IS CENTRED WHERE ITS BUSES MEET TOO, when OpenStreetMap agrees that is its
     centre (17 December 2026, plan item 17; `_meet`). The hub is the anchor rule again, over the
     stops of the place's own locality, counting only routes REGULAR at the stop. It replaces the
     centre chosen above when all of these hold, and otherwise the centre stays:
       - it is more than HUB_MOVE_KM away, so the build's own anchor search does not reach it;
       - it has at least as many regular routes as the best own stop inside that reach;
       - it is within NODE_KM of the OpenStreetMap place node of the town's name, and at least
         NODE_GAIN_KM nearer to it than the centre is. This is what tells a town centre from a
         stand on the main road, or a retail park, with more buses than the village it is named after;
       - it has no fewer routes than the centre when it only ties, and never leaves fewer than
         two, or two thirds or less of them.
     Over the 7,101 towns, 195 move and 63 more were doubtful. Each of those was judged on a map:
     27 were moved, and are in the hand file. It needs the bus database and the OpenStreetMap index.

THE STOP GOES WITH THE CENTRE. `stop` is the hub's ATCO code, or the one the hand file names, and
draft_town.py roots the sheet on it. Left to itself pick_anchor takes the busiest stop of ANY
locality within 0.8 km of the centre, and drew Caversham round Reading station.

The answer is a dict: `centre` ([lat, lon], or None when refused), `source` ("ons", "name",
"hub", "meet", "hand" or "refused"), `why` (one sentence), `stop` where one was chosen, and the
evidence (`onsNearestLocalities`, `onsInOwnLocality`, `nameCentre`, `notOwn`, `hub`, `large`,
`looseName`, `meet`, `ruleAnswer`).

Run from any folder; draft_town.py imports resolve() instead:

  python centre_check.py --naptan "<naptan.sqlite>" --name "<Place>" --ons LAT,LON
         [--district "<District>"] [--ipn "<IPN csv>"] [--gtfs "<bus sqlite>"] [--osm "<osm sqlite>"]

prints one JSON object and exits 0, or 1 when the place is refused. <naptan.sqlite> is the NaPTAN
register naptan_build.py writes; <Place> the place's name without any bracketed suffix; LAT,LON the
ONS built-up-area centroid; <District> its local authority district as the ONS index spells it
(several joined by " / "); <IPN csv> the ONS Index of Place Names; <bus sqlite> the region's bus
database; <osm sqlite> the OpenStreetMap index osm_index.py writes. Without --district and --ipn the district test is skipped; without --gtfs a large place
is reported and not moved; without --gtfs and --osm rule 8 is not asked.
"""
import argparse, csv, datetime, json, math, os, re, sqlite3, statistics, sys
from collections import Counter

import bootstrap_town  # the engine's own anchor rule, so a large place's hub is the build's
import on_demand

MOVE_KM = 1.0
AGREE_OF_FIVE = 3
MAX_MOVE_KM = 5.0      # Littlestone-on-Sea's right move, in its own district, was 3.8 km
SPREAD_KM = 1.6        # the drawing radius: a locality spreading further is larger than the sheet
LARGE_STOPS = 100      # ...and only a town's locality: a rural parish spreads as far on a dozen stops
HUB_MOVE_KM = 0.8      # half the radius, which pick_anchor already searches round the centre
PLAIN_STOPS = 10       # a locality matched only when punctuation is ignored: Newark-on-Trent's stray has 2
NODE_KM = 0.6          # a hub further than this from the town's OpenStreetMap node is not its centre
NODE_GAIN_KM = 0.3     # ...and it must be nearer to the node than the centre it replaces by this much
NODE_REACH_KM = 5.0    # a node of the name further off is another place's
NODE_KINDS = ("city", "town", "village", "suburb", "hamlet", "neighbourhood", "quarter")
REGULAR_DAYS, REGULAR_CALLS = 5, 10    # in the week, at one stop: half the town count's 20, both ways
COUNT_JOURNEYS = 20    # the town count's own line for a route round a point
WEEKS = 4              # the feed's first whole weeks, of which the first FULL_WEEK full one is read
FULL_WEEK = 0.8        # ...so a feed published at Christmas is not read in the week the buses stop.
#                        In the feed of 27 November 2026 that week has 0.89 of the fullest near it,
#                        and the two Christmas weeks 0.67 and 0.77 of a January one.


def _km(a, b, c, d):
    x = math.radians(d - b) * math.cos(math.radians((a + c) / 2))
    y = math.radians(c - a)
    return 6371.0 * math.hypot(x, y)


_PUNCT = str.maketrans({"'": "", "\u2019": "", ".": "", "-": " "})


def exact(s):
    return (s or "").lower()


def plain(s):
    """A name without its apostrophes, hyphens and full stops: "King's Lynn" -> "kings lynn"."""
    return " ".join(exact(s).translate(_PUNCT).split())


_REG = {}


def _register(path):
    """Every active stop once: (atco, common name, locality code, locality name, lat, lon)."""
    if path not in _REG:
        con = sqlite3.connect(path)
        rows = con.execute("select ATCOCode, CommonName, NptgLocalityCode, LocalityName, lat, lon from naptan "
                           "where Status='active' and lat is not null").fetchall()
        con.close()
        by_name, by_plain, grid = {}, {}, {}
        for r in rows:
            by_name.setdefault(exact(r[3]), []).append(r)
            by_plain.setdefault(plain(r[3]), []).append(r)
            grid.setdefault((int(r[4] * 50), int(r[5] * 50)), []).append(r)
        _REG[path] = (by_name, by_plain, grid)
    return _REG[path]


_IPN = {}


def _ipn(path):
    if path not in _IPN:
        grid = {}
        with open(path, encoding="utf-8", errors="replace") as f:
            for r in csv.DictReader(f):
                try:
                    la, lo = float(r["lat"]), float(r["long"])
                except (TypeError, ValueError):
                    continue
                grid.setdefault((int(la * 20), int(lo * 20)), []).append((la, lo, r["lad23nm"], r["place23nm"]))
        _IPN[path] = grid
    return _IPN[path]


def district_of(ipn_path, lat, lon):
    """The ONS index's district of the indexed place nearest a point, or None."""
    g = _ipn(ipn_path)
    ci, cj = int(lat * 20), int(lon * 20)
    best = None
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            for la, lo, lad, _nm in g.get((ci + di, cj + dj), ()):
                d = _km(lat, lon, la, lo)
                if best is None or d < best[0]:
                    best = (d, lad)
    return best[1] if best else None


def _nearest_stops(grid, lat, lon, n):
    ci, cj = int(lat * 50), int(lon * 50)
    pool = [r for di in (-1, 0, 1) for dj in (-1, 0, 1) for r in grid.get((ci + di, cj + dj), ())]
    return sorted(pool, key=lambda r: _km(lat, lon, r[4], r[5]))[:n]


def spread_km(pts, mla, mlo):
    """The distance within which 80% of the points lie from (mla, mlo)."""
    d = sorted(_km(mla, mlo, a, b) for a, b in pts)
    return d[int(0.8 * (len(d) - 1))] if d else 0.0


def hub_of(gtfs_path, stops):
    """The engine's anchor rule over these stops: (lat, lon, name, routes, atco) or None.

    bootstrap_town.pick_anchor itself, with no centre, so the whole locality competes: the stand
    group with the most routes, a named bus station preferred, which is the rule the build will
    then apply round the centre this returns."""
    con = sqlite3.connect(gtfs_path)
    try:
        a = bootstrap_town.pick_anchor(con.cursor(), [(s[0], s[1], s[4], s[5]) for s in stops])
    finally:
        con.close()
    return a and (a["lat"], a["lon"], a["name"], a["routes"], a["atco"])


def _localities(index, spell, name, ons_lat, ons_lon, district, ipn_path):
    """The localities of the name: those that can be the place's own, and those that cannot, with
    why not. `index` is the register keyed by `spell`, which says how names are compared."""
    districts = {d.strip().lower() for d in (district or "").split("/") if d.strip()}
    locs = {}
    for nm in [name] + [f"{name} {s}" for s in ("town centre", "city centre", "centre")]:
        for r in index.get(spell(nm), ()):
            locs.setdefault(r[2], {"name": r[3], "stops": []})["stops"].append(r)
    cands, elsewhere = [], []
    for code, v in locs.items():
        mla = statistics.median(s[4] for s in v["stops"])
        mlo = statistics.median(s[5] for s in v["stops"])
        d = _km(ons_lat, ons_lon, mla, mlo)
        lad = district_of(ipn_path, mla, mlo) if (districts and ipn_path) else None
        c = {"code": code, "locality": v["name"], "stops": len(v["stops"]), "lat": round(mla, 5),
             "lon": round(mlo, 5), "km_from_ons": round(d, 2), "district": lad,
             "_rank": (0 if spell(v["name"]) != spell(name) else 1, d), "_stops": v["stops"]}
        why_not = []
        if d > MAX_MOVE_KM:
            why_not.append(f"{c['km_from_ons']} km from the ONS point")
        if lad is not None and lad.lower() not in districts:
            why_not.append(f"in {lad}, not {district}")
        (elsewhere if why_not else cands).append((c, why_not))
    return cands, elsewhere


def _loosely(by_plain, name, ons_lat, ons_lon, district, ipn_path):
    """Rule 6: the localities of the name when its punctuation is ignored."""
    found, _ = _localities(by_plain, plain, name, ons_lat, ons_lon, district, ipn_path)
    return [(c, w) for c, w in found if c["district"] is not None and c["stops"] >= PLAIN_STOPS]


def _feed_monday(gtfs_path):
    """The first Monday on or after the feed's own date (feed_info.json beside it), or after today."""
    day = datetime.date.today()
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(gtfs_path)), "feed_info.json"), encoding="utf-8") as f:
            day = datetime.datetime.strptime(str(json.load(f)["feed_info"]["feed_version"])[:8], "%Y%m%d").date()
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return day + datetime.timedelta(-day.weekday() % 7)


def _full_monday(cur, monday):
    """The first of the WEEKS weeks from `monday` with FULL_WEEK of the fullest's journeys.

    Asked of the whole feed, once. Asked of one town's stops it moved 34 of the 7,101 towns: a
    village's few buses vary that much from week to week (17 December 2026)."""
    key = (_path(cur), monday)
    if key not in _WEEK:
        journeys = dict(cur.execute("SELECT service_id, COUNT(*) FROM trips GROUP BY service_id"))
        weeks = [monday + datetime.timedelta(7 * w) for w in range(WEEKS)]
        size = [sum(n * len(on) for sid, on in _days_on(cur, journeys, w).items() for n in (journeys[sid],)) for w in weeks]
        _WEEK[key] = next(w for w, n in zip(weeks, size) if n >= FULL_WEEK * max(size))
    return _WEEK[key]


def _days_on(cur, services, monday):
    """{service: the weekdays (0 to 6) it runs on in that week}."""
    key = (_path(cur), monday)
    if key not in _DAYS:
        days = [(monday + datetime.timedelta(d)).strftime("%Y%m%d") for d in range(7)]
        on = {r[0]: {i for i, d in enumerate(days) if str(r[i + 1]) == "1" and str(r[8]) <= d <= str(r[9])}
              for r in cur.execute("SELECT service_id, monday, tuesday, wednesday, thursday, friday, saturday, "
                                   "sunday, start_date, end_date FROM calendar")}
        for sid, d, kind in cur.execute("SELECT service_id, date, exception_type FROM calendar_dates "
                                        "WHERE date BETWEEN ? AND ?", (days[0], days[-1])):
            (on.setdefault(sid, set()).add if str(kind) == "1" else on.setdefault(sid, set()).discard)(days.index(d))
        _DAYS[key] = on
    return {sid: _DAYS[key].get(sid, set()) for sid in services}


def _path(cur):
    return cur.execute("PRAGMA database_list").fetchone()[2]


_WEEK, _DAYS = {}, {}


def regular_routes(cur, ids, monday, together=False):
    """{stop: {route: calls}} of the buses running REGULAR_DAYS days and REGULAR_CALLS calls in the week.

    `together` counts the stops as one, each journey once, and asks for COUNT_JOURNEYS: the rule
    busmaps' town count uses for the routes round a point."""
    ids, groups = sorted(ids), {}
    for i in range(0, len(ids), 500):
        part = ids[i:i + 500]
        for stop, route, sid, trip in cur.execute(
                "SELECT st.stop_id, COALESCE(NULLIF(r.route_short_name,''), NULLIF(r.route_long_name,''), r.route_id), "
                "t.service_id, t.trip_id FROM stop_times st JOIN trips t ON t.trip_id=st.trip_id "
                "JOIN routes r ON r.route_id=t.route_id WHERE st.stop_id IN (%s) AND "
                "(COALESCE(NULLIF(r.route_type,''),'3')='3' OR CAST(r.route_type AS INT) BETWEEN 700 AND 799)"
                % ",".join("?" * len(part)), part):
            g = groups.setdefault(("" if together else stop, route), {}).setdefault(sid, Counter())
            g[trip] = 1 if together else g[trip] + 1
    runs = _days_on(cur, {sid for g in groups.values() for sid in g}, monday)
    out = {}
    for (stop, route), g in groups.items():
        calls = sum(sum(trips.values()) * len(runs[sid]) for sid, trips in g.items())
        if calls >= (COUNT_JOURNEYS if together else REGULAR_CALLS) and len(set().union(*(runs[s] for s in g))) >= REGULAR_DAYS:
            out.setdefault(stop, {})[route] = calls
    return out


_FEED = {}


def _feed_stops(cur):
    """Every stop of the feed once: (id, name, lat, lon). `stops` has no index on position."""
    key = _path(cur)
    if key not in _FEED:
        _FEED[key] = [(i, nm, float(la), float(lo)) for i, nm, la, lo in cur.execute(
            "SELECT stop_id, stop_name, stop_lat, stop_lon FROM stops WHERE stop_lat<>'' AND stop_lon<>''")]
    return _FEED[key]


def place_node(osm_path, name, lat, lon):
    """The nearest OpenStreetMap place node of the name within NODE_REACH_KM: (lat, lon), or None."""
    dy = NODE_REACH_KM / 111.0
    dx = dy / math.cos(math.radians(lat))
    con = sqlite3.connect(f"file:{osm_path}?mode=ro", uri=True)
    try:
        rows = con.execute("SELECT nodes.lat, nodes.lon, tags FROM node_rt JOIN nodes ON nodes.id=node_rt.id "
                           "WHERE node_rt.minlat<=? AND node_rt.maxlat>=? AND node_rt.minlon<=? AND node_rt.maxlon>=? "
                           "AND instr(tags, '\"place\"')>0", (lat + dy, lat - dy, lon + dx, lon - dx)).fetchall()
    finally:
        con.close()
    best = None
    for la, lo, tags in rows:
        t = json.loads(tags)
        if t.get("place") in NODE_KINDS and plain(t.get("name")) == plain(name):
            d = _km(lat, lon, la / 1e7, lo / 1e7)
            if d < NODE_REACH_KM and (best is None or d < best[0]):
                best = (d, la / 1e7, lo / 1e7)
    return best and best[1:]


def _own_stops(naptan_path, name, ons, centre, district, ipn_path):
    """(stops, locality) of the one settlement the centre is in: the nearest locality of the name and
    its Town Centre child, or with none of the name the locality of the five stops nearest the centre
    when the place's name contains its name ("Brighton" for "Brighton and Hove")."""
    by_name, by_plain, grid = _register(naptan_path)
    cands = [c for c, _w in _localities(by_name, exact, name, *ons, district, ipn_path)[0]]
    if not cands:
        cands = [c for c, _w in _loosely(by_plain, name, *ons, district, ipn_path)]
    if cands:
        own = min(cands, key=lambda c: _km(*centre, c["lat"], c["lon"]))
        return ([s for c in cands if c is own or "cent" in c["locality"].lower() for s in c["_stops"]], own["locality"])
    near = _nearest_stops(grid, *centre, 5)
    if not near:
        return [], None
    code = Counter(r[2] for r in near).most_common(1)[0][0]
    stops = [r for r in _nearest_stops(grid, *centre, 4000) if r[2] == code]
    inside = set(plain(stops[0][3]).split()) <= set(plain(name).split())
    return (stops if inside else []), stops[0][3]


def _meet(out, naptan_path, name, ons, district, ipn_path, gtfs_path, osm_path):
    """Rule 8, on an answer the rules above have given: moved to where the buses meet, or as it was."""
    c = out["centre"]
    stops, locality = _own_stops(naptan_path, name, ons, c, district, ipn_path)
    if not stops:
        return out
    con = sqlite3.connect(gtfs_path)
    try:
        cur = con.cursor()
        week = _full_monday(cur, _feed_monday(gtfs_path))
        regular = regular_routes(cur, [s[0] for s in stops], week)
        rows = {}
        for i in sorted(regular):
            r = cur.execute("SELECT stop_id, stop_name, stop_lat, stop_lon FROM stops WHERE stop_id=?", (i,)).fetchone()
            if r and not on_demand.is_area(r[1]):
                rows[i] = (r[0], r[1], float(r[2]), float(r[3]))
        if not rows:
            return out
        h, reach = bootstrap_town.rank_hubs(list(rows.values()), regular, c, HUB_MOVE_KM)
        d = round(_km(*c, h["lat"], h["lon"]), 2)
        if d <= HUB_MOVE_KM:
            return out
        node = place_node(osm_path, name, *c)
        inner = reach["routes"] if reach else 0
        was = _routes_round(cur, c, week, together=True)     # as the town list counts it
        now = _routes_round(cur, (h["lat"], h["lon"]), week)
    finally:
        con.close()
    out["meet"] = m = {"stop": h["atco"], "name": h["name"], "locality": locality, "routes": h["routes"],
                       "inReach": inner, "routesRound": [was, now], "lat": round(h["lat"], 5),
                       "lon": round(h["lon"], 5), "km_from_centre": d}
    if node:
        near, far = round(_km(h["lat"], h["lon"], *node), 2), round(_km(*c, *node), 2)
        m["km_from_node"] = [far, near]
    if h["routes"] < inner:
        m["stays"] = "a stop in reach of the centre has more routes"
    elif not node:
        m["stays"] = "OpenStreetMap has no place of the name near"
    elif not (near <= NODE_KM and near <= round(far - NODE_GAIN_KM, 2)):
        m["stays"] = "it is not clearly nearer the town's place on OpenStreetMap"
    elif h["routes"] == inner and now < was:
        m["stays"] = "it only ties, and has fewer routes round it"
    elif (now < 2 <= was) or now <= 0.67 * was:
        m["stays"] = "too many of the routes would be lost"
    else:
        out.update(centre=[m["lat"], m["lon"]], source="meet", stop=h["atco"],
                   why=f"the centre is where {locality}'s buses meet: {h['name']} ({h['routes']} regular routes, "
                       f"{inner} at the best stop in reach before), {m['km_from_centre']} km away and "
                       f"{m['km_from_node'][1]} km from the town's place on OpenStreetMap")
    return out


def _routes_round(cur, at, monday, km=1.0, together=False):
    """How many routes are regular at a stop within `km` of a point, or at all its stops together."""
    dy = km / 111.0
    dx = dy / math.cos(math.radians(at[0]))
    ids = [i for i, nm, la, lo in _feed_stops(cur)
           if abs(la - at[0]) <= dy and abs(lo - at[1]) <= dx and _km(*at, la, lo) <= km and not on_demand.is_area(nm)]
    return len(set().union(*regular_routes(cur, ids, monday, together).values())) if ids else 0


def resolve(naptan_path, name, ons_lat, ons_lon, district=None, ipn_path=None, gtfs_path=None, osm_path=None):
    """Rules 1 to 6, then rule 8 when there is a bus database and an OpenStreetMap index to ask."""
    out = _by_name(naptan_path, name, ons_lat, ons_lon, district, ipn_path, gtfs_path)
    if out["centre"] is None or not (gtfs_path and osm_path):
        return out
    return _meet(out, naptan_path, name, (ons_lat, ons_lon), district, ipn_path, gtfs_path, osm_path)


def _by_name(naptan_path, name, ons_lat, ons_lon, district=None, ipn_path=None, gtfs_path=None):
    by_name, by_plain, grid = _register(naptan_path)
    cands, elsewhere = _localities(by_name, exact, name, ons_lat, ons_lon, district, ipn_path)
    near = _nearest_stops(grid, ons_lat, ons_lon, 5)

    def among(found):
        codes = {c["code"] for c, _w in found}
        return sum(1 for r in near if r[2] in codes)

    in_own, loose = among(cands + elsewhere), False
    if not cands and in_own < AGREE_OF_FIVE:
        found = _loosely(by_plain, name, ons_lat, ons_lon, district, ipn_path)
        if found:
            cands, in_own, loose = found, among(found), True
    out = {"name": name, "ons": [ons_lat, ons_lon], "onsNearestLocalities": [r[3] for r in near],
           "onsInOwnLocality": f"{in_own}/{len(near)}"}
    if elsewhere:
        out["notOwn"] = [{"locality": c["locality"], "km_from_ons": c["km_from_ons"], "district": c["district"],
                          "why": "; ".join(w)} for c, w in elsewhere]
    if loose:
        out["looseName"] = True
    if not cands and not elsewhere:
        out.update(centre=[ons_lat, ons_lon], source="ons", why="no NaPTAN locality of this name")
        return out
    if in_own >= AGREE_OF_FIVE:
        # the locality the ONS point is in: the commonest of its nearest stops' own-name codes
        known = {c["code"]: c for c, _w in (cands if loose else cands + elsewhere)}
        codes = [r[2] for r in near if r[2] in known]
        own = known[max(codes, key=codes.count)]     # a tie goes to the nearest, never to a set's order (Ashmore)
        out.update(centre=[ons_lat, ons_lon], source="ons", why="the ONS point is in the place's own locality")
    else:
        if not cands:
            c, w = min(elsewhere, key=lambda cw: cw[0]["km_from_ons"])
            out.update(centre=None, source="refused",
                       why=f"the ONS point is in {near[0][3] if near else '?'}, and the only locality named "
                           f"{name} ({c['locality']}) is {'; '.join(w)}: the name points to another place")
            return out
        own = min((c for c, _w in cands), key=lambda c: c["_rank"])
        if own["km_from_ons"] > MOVE_KM:
            out.update(centre=[own["lat"], own["lon"]], source="name",
                       why=f"the ONS point is in {near[0][3] if near else '?'}, not {own['locality']}, "
                           f"and the name's centre is {own['km_from_ons']} km away")
        else:
            out.update(centre=[ons_lat, ons_lon], source="ons",
                       why=f"the ONS point is outside {own['locality']} but within {MOVE_KM} km of its centre")
    stops = own.pop("_stops")
    own.pop("_rank")
    own["spread_km"] = round(spread_km([(s[4], s[5]) for s in stops], own["lat"], own["lon"]), 2)
    out["nameCentre"] = own
    if own["spread_km"] > SPREAD_KM and own["stops"] >= LARGE_STOPS:
        if not gtfs_path:
            out["large"] = f"{own['locality']} spreads {own['spread_km']} km; no bus database given, so its hub was not looked for"
            return out
        h = hub_of(gtfs_path, stops)
        if h:
            d = _km(out["centre"][0], out["centre"][1], h[0], h[1])
            out["hub"] = {"stop": h[4], "name": h[2], "routes": h[3], "lat": round(h[0], 5), "lon": round(h[1], 5),
                          "km_from_centre": round(d, 2)}
            if d > HUB_MOVE_KM:
                out.update(centre=[round(h[0], 5), round(h[1], 5)], source="hub", stop=h[4],
                           why=f"{own['locality']} spreads {own['spread_km']} km, wider than the sheet, so the "
                               f"centre is where its buses meet: {h[2]} ({h[3]} routes), {round(d, 2)} km from "
                               f"the centre the name gave")
    return out


def read_hand(path):
    """The hand file: the town's full name in the town list -> its row (code, name, lat, lon, why).
    Every row needs its point and its reason: a centre nobody can explain is not used. `stop` may
    name the bus stop (ATCO code) the sheet is rooted on; without it the build picks one."""
    with open(path, encoding="utf-8", newline="") as f:
        rows = {r["name"]: r for r in csv.DictReader(f)}
    for name, r in rows.items():
        float(r["lat"]), float(r["lon"])
        if not (r.get("why") or "").strip():
            raise ValueError(f"{path}: the centre chosen by hand for {name} gives no reason")
    return rows


def resolve_town(naptan_path, full_name, ons_lat, ons_lon, district=None, ipn_path=None, gtfs_path=None,
                 hand=None, osm_path=None):
    """resolve(), then the town's row of the hand file, when it has one (rule 7).

    `full_name` is the town list's name, its bracketed district included: the bracket tells two
    towns apart in the hand file, and is not part of the name NaPTAN knows. The rule's own answer
    is kept as `ruleAnswer`, and a town the rule refused takes its `nameCentre` from round the
    chosen point, because the near-copy rule counts the stops of the place's own locality."""
    name = re.sub(r"\s*\(.*\)", "", full_name).strip()
    r = resolve(naptan_path, name, ons_lat, ons_lon, district, ipn_path, gtfs_path, osm_path)
    row = (hand or {}).get(full_name)
    if row is None:
        return r
    at = [float(row["lat"]), float(row["lon"])]
    out = dict(r, centre=at, source="hand", why=f"chosen by hand: {row['why'].strip()}",
               ruleAnswer={k: r[k] for k in ("centre", "source", "why")})
    out.pop("stop", None)          # the rule's stop belongs to the rule's centre
    if (row.get("stop") or "").strip():
        out["stop"] = row["stop"].strip()
    if "nameCentre" not in out:
        near = resolve(naptan_path, name, at[0], at[1], district, ipn_path)
        if "nameCentre" in near:
            out["nameCentre"] = near["nameCentre"]
    return out


def main():
    ap = argparse.ArgumentParser(description="A place's centre from its name, the ONS centroid checked against it.")
    ap.add_argument("--naptan", required=True, help="the NaPTAN register naptan_build.py writes")
    ap.add_argument("--name", required=True, help="the place's name, without a bracketed suffix")
    ap.add_argument("--ons", required=True, help="LAT,LON of the ONS built-up-area centroid")
    ap.add_argument("--district", default=None, help="the place's district as the ONS index spells it")
    ap.add_argument("--ipn", default=None, help="the ONS Index of Place Names CSV")
    ap.add_argument("--gtfs", default=None, help="the region's bus database, for where the buses meet")
    ap.add_argument("--osm", default=None, help="the OpenStreetMap index osm_index.py writes, for rule 8")
    a = ap.parse_args()
    la, lo = [float(x) for x in a.ons.split(",")]
    r = resolve(a.naptan, a.name, la, lo, a.district, a.ipn, a.gtfs, a.osm)
    print(json.dumps(r, indent=1, ensure_ascii=False))
    return 1 if r["source"] == "refused" else 0


if __name__ == "__main__":
    sys.exit(main())
