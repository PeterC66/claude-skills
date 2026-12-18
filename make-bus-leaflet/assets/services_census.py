#!/usr/bin/env python3
"""services_census.py -- does a town's S1 record list every live route that calls at
its centre? A check on the DATA, not the sheet.

WHY. T4 (buses-data plan, 30 November 2026) judged 33 drafted pairs as A4 and four
were false, and every one of the four was a sheet drawn correctly from the wrong list
of services: Saffron Walden without the 301 and the 7, Darfield without the X19, its
most frequent route, Sonning Common without the 25 to Reading, Wooler without the 464
and the 267. All four passed every check, because every check reads the sheet, and a
sheet can be checked only for what it draws. Wooler was judged usable by eye. What a
sheet leaves out has to be MEASURED, against the feed, and this is that measurement.

WHAT IT COUNTS. Every route (by short name, as S1 lists them) with a trip calling at
a stop within `km` of the centre -- 1 km, the count's own `routes_1.0km` -- that is
still LIVE: its last date in the feed is today or later. That is deliberately wider
than S1's expiry rule. A route ending inside the rule's window at its operator's
publication horizon (publication_horizon.py) is kept by S1 and counted here; one
ending there OFF a horizon may be a withdrawal or may not, and the feed cannot always
say which: Wooler's 464, 267 and 418 are Borders Buses' date-listed services, all
ending 24 December 2026, while five more of its routes run to August 2027, so no
share of its routes marks the date. S1 drops such a route, and the census refuses
the build until a person writes it into `notOnLeaflet[]` or a newer feed settles it.
A refused town is better than a sheet that leaves out its most frequent bus.

WHAT REFUSES. A live census route that is not in S1's `services[]` is LOST, unless a
PERSON has written it into `notOnLeaflet[]` (an entry whose `source` is not "gtfs").
An automatic drop is not a decision -- the expiry rule's own entries are exactly what
lost Wooler its routes -- so it is reported with the reason S1 gave and still refuses.

AN ENDING ROUTE IS NOT LOST EITHER (engine 1.2.12, buses-data plan item 15). A route is
ENDING when it is live, its last date is inside the window, S1 dropped it by the expiry
rule itself (an entry flagged `expiring`, which bootstrap_town.py sets on no other drop),
and it is MINOR: fewer than MINOR_SHARE (half) of the trips the busiest route here makes
at the stops within `km`. So the busiest route, and one tied with it, is never minor; nor is a
route nearly as busy, as Aintree's 20 (319 trips beside the 21's 321) is, which "not the
busiest" alone would have left off on the 27 November 2026 feed. An ending route is left off the sheet and named in its note with
the date the data gives (draft_town.py), and the town draws. The guard is the point:
Darfield's X19 was its most frequent bus, and a date-listed registration that gets
renewed would otherwise publish exactly T4's false sheet with a footnote under it. So
the busiest route still refuses, as does any other drop, until a person or a newer
feed settles it.

A DIAL-A-RIDE IS NOT LOST. A route whose every journey here is one you book (on_demand.py)
is left off the sheet on purpose and named in its note, so it is listed as not live.

WHAT IT DOES NOT SHARE WITH S1. S1 selects stops by bootstrap_town.py's circle and
gtfs_query.py's town_stops table, and before T4's fix by ATCO prefix; the census
walks the stops table itself, at its own radius, and groups trips by route itself.
It reads publication_horizon.py only to EXPLAIN a lost route, never to decide one,
so a fault in the horizon rule makes S1 drop a route and the census still sees it.

Usage (run from anywhere; every path is an argument):
  python services_census.py "<S1 run folder>" --db "<feed sqlite>"
      [--centre LAT,LON] [--km 1.0] [--expiring-days 28] [--today YYYYMMDD] [--json OUT]

`<S1 run folder>` is a town's `S1-services/<run>` folder holding verified-services.json.
Without --centre the centre is read from that folder's routes.draft.json (`_near`), or
from the "centre LAT, LON" line bootstrap-report.md prints. Exit 0 when nothing is
lost (an ending route is not lost), 1 when a route is, 2 when the census cannot be taken (no centre, no record, or
no stop within reach -- an empty census is not a pass).
"""
import argparse
import datetime
import json
import math
import os
import re
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import on_demand  # noqa: E402
import publication_horizon  # noqa: E402

CENSUS_KM = 1.0
# An ending route is left off only when it makes fewer than this share of the busiest route's trips.
MINOR_SHARE = 0.5


def _km(la1, lo1, la2, lo2):
    la1, lo1, la2, lo2 = map(math.radians, (la1, lo1, la2, lo2))
    a = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


def take(cur, centre, km=CENSUS_KM, expiring_days=28, today=None):
    """[{route, operators, validTo, nearestKm, nearestStop, live, why}] for every route
    calling within `km` of `centre`, sorted by route. None when no stop is in reach."""
    today = today or datetime.date.today().strftime("%Y%m%d")
    window = (datetime.datetime.strptime(today, "%Y%m%d")
              + datetime.timedelta(days=max(expiring_days, 0))).strftime("%Y%m%d")
    near = {}
    for sid, nm, la, lo in cur.execute(
            "SELECT stop_id, stop_name, stop_lat, stop_lon FROM stops WHERE stop_lat<>'' AND stop_lon<>''"):
        try:
            d = _km(centre[0], centre[1], float(la), float(lo))
        except (TypeError, ValueError):
            continue
        if d <= km:
            near[sid] = (d, nm)
    if not near:
        return None
    cur.execute("DROP TABLE IF EXISTS _census_stops")
    cur.execute("CREATE TEMP TABLE _census_stops(stop_id TEXT PRIMARY KEY)")
    cur.executemany("INSERT OR IGNORE INTO _census_stops VALUES (?)", [(s,) for s in near])
    zones, booked = on_demand.booked(cur)
    rows = cur.execute(
        """SELECT DISTINCT r.route_short_name, a.agency_name, t.service_id, st.stop_id, %s
           FROM stop_times st JOIN trips t ON t.trip_id=st.trip_id
           JOIN routes r ON r.route_id=t.route_id
           LEFT JOIN agency a ON a.agency_id=r.agency_id
           WHERE st.stop_id IN (SELECT stop_id FROM _census_stops)"""
        % ("t.trip_id" if booked else "NULL")).fetchall()
    # Trips calling here, per route: the busiest-route guard's measure (1.2.12). A trip is
    # counted once however many of the census stops it calls at.
    trips = {str(r): n for r, n in cur.execute(
        """SELECT r.route_short_name, COUNT(DISTINCT t.trip_id)
           FROM stop_times st JOIN trips t ON t.trip_id=st.trip_id
           JOIN routes r ON r.route_id=t.route_id
           WHERE st.stop_id IN (SELECT stop_id FROM _census_stops)
           GROUP BY r.route_short_name""")}
    runs = {str(r) for r, _o, _v, sid, tid in rows if sid not in zones and tid not in booked}
    rows = sorted({(r, o, v, sid) for r, o, v, sid, tid in rows
                   if str(r) not in runs or (sid not in zones and tid not in booked)},
                  key=lambda x: tuple(str(y) for y in x))
    ends = {}

    def end_of(svc):
        if svc not in ends:
            e = [x[0] for x in cur.execute("SELECT end_date FROM calendar WHERE service_id=?", (svc,))]
            e += [x[0] for x in cur.execute(
                "SELECT date FROM calendar_dates WHERE service_id=? AND exception_type='1'", (svc,))]
            e = [str(x) for x in e if x]
            ends[svc] = max(e) if e else None
        return ends[svc]

    by = {}
    for route, op, svc, sid in rows:
        r = by.setdefault(str(route), {"route": str(route), "operators": set(), "validTo": None,
                                       "nearestKm": None, "nearestStop": None})
        if op:
            r["operators"].add(op)
        e = end_of(svc)
        if e and (r["validTo"] is None or e > r["validTo"]):
            r["validTo"] = e
        d, nm = near[sid]
        if r["nearestKm"] is None or (d, sid) < (r["nearestKm"], r["nearestStop"][0]):
            r["nearestKm"], r["nearestStop"] = d, (sid, nm)
    horizons = publication_horizon.Horizons(cur)
    out = []
    for r in sorted(by.values(), key=lambda x: (len(x["route"]), x["route"])):
        vt = r["validTo"]
        ops = " / ".join(sorted(r["operators"]))
        # LIVE MEANS IT RUNS TODAY OR LATER, and nothing else: whether a route ending
        # inside the window is being withdrawn is exactly what the feed cannot always
        # say (Wooler's), so the census does not guess, and the horizon only explains.
        ending = False
        if r["route"] not in runs:
            live, why = False, "runs only when somebody books it, so it is named in the map's note"
        elif not vt:
            live, why = False, "no calendar date in the feed"
        elif vt < today:
            live, why = False, f"ran out on {vt}"
        elif vt >= window:
            live, why = True, f"runs to {vt}"
        else:
            h = horizons.at(ops, vt, today)
            live, ending = True, True
            why = (horizons.describe(h, vt) if h
                   else f"ends {vt}, inside {expiring_days} days and not at a date most of its "
                        f"operator's routes end on, so the feed cannot say whether it is being "
                        f"withdrawn; a person must, in notOnLeaflet[]")
        out.append({"route": r["route"], "operators": ops, "validTo": vt,
                    "nearestKm": round(r["nearestKm"], 3),
                    "nearestStop": f"{r['nearestStop'][1]} ({r['nearestStop'][0]})",
                    "live": live, "ending": ending, "trips": trips.get(r["route"], 0), "why": why})
    return out


def compare(census, record):
    """Split the census against an S1 record: (listed, decided, lost, ending).

    `ending` is the live routes S1 dropped by its expiry rule that are minor, making fewer
    than MINOR_SHARE of the busiest route's trips here (see the module's note); each is left
    off the sheet and named in its note."""
    services = {str(s.get("route")) for s in record.get("services", [])}
    nol = {}
    for e in record.get("notOnLeaflet", []) or []:
        nol[str(e.get("route"))] = e
    busiest = max((c.get("trips", 0) for c in census if c["live"]), default=0)
    listed, decided, lost, ending = [], [], [], []
    for c in census:
        if not c["live"]:
            continue
        e = nol.get(c["route"])
        if c["route"] in services:
            listed.append(c)
        elif e and e.get("source", "gtfs") != "gtfs":
            decided.append({**c, "reason": e.get("reason", "")})
        elif c.get("ending") and e and e.get("expiring"):
            if c.get("trips", 0) < MINOR_SHARE * busiest:
                ending.append(c)
            else:
                lost.append({**c, "s1": f"dropped by S1: {e.get('reason', '')}; it makes {c.get('trips', 0)} trips "
                                        f"here and the busiest route {busiest}, so it is not minor and "
                                        f"is not left off"})
        else:
            lost.append({**c, "s1": (f"dropped by S1: {e.get('reason', '')}" if e
                                     else "not in S1's record at all")})
    return listed, decided, lost, ending


CENTRE_LINE = re.compile(r"centre\s+(-?\d+\.\d+),\s*(-?\d+\.\d+)")


def _read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def centre_of(s1_dir):
    """The centre an S1 run was drafted round: routes.draft.json's `_near`, else the
    line bootstrap-report.md prints. None when neither says."""
    p = os.path.join(s1_dir, "routes.draft.json")
    if os.path.isfile(p):
        near = json.loads(_read(p)).get("_near")
        if near:
            return float(near[0]), float(near[1])
    p = os.path.join(s1_dir, "bootstrap-report.md")
    if os.path.isfile(p):
        m = CENTRE_LINE.search(_read(p))
        if m:
            return float(m.group(1)), float(m.group(2))
    return None


def run(db, s1_dir, centre=None, km=CENSUS_KM, expiring_days=28, today=None):
    """The whole check: (exit code, report dict, lines to print)."""
    rec_path = os.path.join(s1_dir, "verified-services.json")
    if not os.path.isfile(rec_path):
        return 2, None, [f"CANNOT TELL: no verified-services.json in {s1_dir}"]
    centre = centre or centre_of(s1_dir)
    if not centre:
        return 2, None, [f"CANNOT TELL: no centre given and none recorded in {s1_dir}"]
    record = json.loads(_read(rec_path))
    con = sqlite3.connect(db)
    try:
        census = take(con.cursor(), centre, km, expiring_days, today)
    finally:
        con.close()
    if census is None:
        return 2, None, [f"CANNOT TELL: no stop in the feed within {km} km of {centre[0]},{centre[1]}"]
    listed, decided, lost, ending = compare(census, record)
    gone = [c for c in census if not c["live"]]
    busiest = max((c["trips"] for c in census if c["live"]), default=0)
    lines = [f"services census: {len(census)} route(s) call within {km} km of "
             f"{centre[0]:.5f},{centre[1]:.5f}; {len(listed)} live and listed, "
             f"{len(decided)} left off by a person, {len(ending)} ending and left off, "
             f"{len(gone)} not live, {len(lost)} LOST"]
    for c in lost:
        lines.append(f"  LOST {c['route']} ({c['operators']}): calls at {c['nearestStop']}, "
                     f"{c['nearestKm']:.2f} km from the centre; {c['why']}; {c['s1']}")
    # busmaps' tile_record.py reads this line: keep "ENDING <route> (<ops>): ends <yyyymmdd>, not drawn".
    for c in ending:
        lines.append(f"  ENDING {c['route']} ({c['operators']}): ends {c['validTo']}, not drawn; "
                     f"{c['trips']} trips here, the busiest route has {busiest}")
    for c in gone:
        lines.append(f"  not live {c['route']}: {c['why']}")
    report = {"centre": list(centre), "km": km, "today": today, "census": census,
              "lost": [c["route"] for c in lost], "decided": [c["route"] for c in decided],
              "ending": [{"route": c["route"], "operators": c["operators"], "validTo": c["validTo"]}
                         for c in ending]}
    return (1 if lost else 0), report, lines


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("s1_dir", help="a town's S1-services/<run> folder")
    ap.add_argument("--db", required=True, help="the BODS feed sqlite the town was built from")
    ap.add_argument("--centre", help="LAT,LON; default: the one the S1 run records")
    ap.add_argument("--km", type=float, default=CENSUS_KM)
    ap.add_argument("--expiring-days", type=int, default=28)
    ap.add_argument("--today", help="YYYYMMDD; default today. Set it to re-take a past build's census.")
    ap.add_argument("--json", help="write the census here")
    a = ap.parse_args()
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    centre = tuple(float(x) for x in a.centre.split(",")) if a.centre else None
    if not os.path.isfile(a.db):
        print(f"--db {a.db!r} is not a file", file=sys.stderr)
        return 2
    code, report, lines = run(a.db, a.s1_dir, centre, a.km, a.expiring_days, a.today)
    for ln in lines:
        print(ln, file=(sys.stderr if code == 2 else sys.stdout))
    if report and a.json:
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2, ensure_ascii=False)
    print({0: "PASS", 1: "REFUSED (services census)", 2: "CANNOT TELL"}[code])
    return code


if __name__ == "__main__":
    sys.exit(main())
