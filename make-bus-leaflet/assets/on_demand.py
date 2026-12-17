#!/usr/bin/env python3
"""on_demand.py -- which journeys in the feed are a bus you book, not a bus that runs?

The national feed carries some dial-a-rides as if they were timetabled. Lincolnshire's
(TransportConnect's 4S, 15B, 53C and some twenty more) are filed as journeys calling at
dozens of dummy stops, each named "Demand Responsive Area" and standing for a village the
bus may be sent to, in no real order and many in the same minute. The engine joined them
up and drew a bus route: 7 of the 85 sheets drawn from engine 1.2.7's three proving
samples had one, and 1.2.6 drew them alike (buses-data plan item 16, 17 December 2026).

THE RULE, read off the whole feed of 27 November 2026 (12,509 routes):

  * a journey is BOOKED when at least AREA_SHARE of its stops are such areas. Of the 746
    journeys calling at one, 627 are half areas or more; a real bus that touches
    one (Compass Travel's 99, Stagecoach's M4) does so at a stop or two. Centrebus's 367
    runs to a timetable on some journeys and to bookings on others, so this is asked of
    the journey and not of the route;
  * and every journey of a route is booked when the route calls at such areas and its
    median speed, stop to stop in the order filed, is over IMPOSSIBLE_KMH. Peterborough's
    4P (103 km/h) and Rutland's 4R (343) name mostly real stops, ten villages to a minute.
    No timetabled route with an area in it passes 44, and no coach in the feed 68.
    Speed ALONE is not asked: a handful of ordinary buses have broken times, and nothing
    in the feed says those are booked.

An area is not a stop either, whoever calls there: it is the middle of a zone, so no line
is drawn to it and no town is served by it.
"""
import math
import statistics

AREA_SHARE = 0.5
IMPOSSIBLE_KMH = 80
AREA_NAMES = ("%demand responsive%", "%flexible zone%")


def area_stops(cur):
    """The ids of the feed's dummy stops."""
    return {r[0] for r in cur.execute(
        "SELECT stop_id FROM stops WHERE " + " OR ".join("stop_name LIKE ?" for _ in AREA_NAMES), AREA_NAMES)}


def is_area(name):
    """Is a stop of this name one of them? The same test, for a name already read."""
    return any(a.strip("%") in (name or "").lower() for a in AREA_NAMES)


def _secs(t):
    try:
        h, m, s = str(t).split(":")
        return int(h) * 3600 + int(m) * 60 + int(s)
    except ValueError:
        return None


def _kmh(calls, where):
    """A journey's speed along its stops; infinite when it takes no time; None when it cannot be said."""
    at = [where[s] for s, _t in calls if s in where]
    t0, t1 = _secs(calls[0][1]), _secs(calls[-1][1])
    if len(at) < 4 or t0 is None or t1 is None:
        return None
    km = sum(math.hypot((a[0] - b[0]) * 111.2, (a[1] - b[1]) * 111.2 * math.cos(math.radians(a[0])))
             for a, b in zip(at, at[1:]))
    return km / ((t1 - t0) / 3600) if t1 > t0 else math.inf


def booked(cur):
    """(ids of the area stops, ids of the booked journeys), over the whole feed.

    Cheap: only a route calling at an area is read, and there are 45 of those nationally.
    """
    areas = sorted(area_stops(cur))
    touched = set()
    for i in range(0, len(areas), 500):
        part = areas[i:i + 500]
        touched |= {r[0] for r in cur.execute(
            "SELECT DISTINCT t.route_id FROM stop_times st JOIN trips t ON t.trip_id=st.trip_id "
            "WHERE st.stop_id IN (%s)" % ",".join("?" * len(part)), part)}
    areas, out = set(areas), set()
    for rid in touched:
        journeys = {t[0]: cur.execute(
            "SELECT stop_id, COALESCE(NULLIF(departure_time,''), arrival_time) FROM stop_times WHERE trip_id=? "
            "ORDER BY CAST(stop_sequence AS INT)", (t[0],)).fetchall()
            for t in cur.execute("SELECT trip_id FROM trips WHERE route_id=?", (rid,)).fetchall()}
        journeys = {t: c for t, c in journeys.items() if c}
        where = {}
        for sid in {s for c in journeys.values() for s, _t in c}:
            row = cur.execute("SELECT stop_lat, stop_lon FROM stops WHERE stop_id=?", (sid,)).fetchone()
            try:
                where[sid] = (float(row[0]), float(row[1]))
            except (TypeError, ValueError):
                pass
        speeds = [v for v in (_kmh(c, where) for c in journeys.values()) if v is not None]
        if speeds and statistics.median(speeds) > IMPOSSIBLE_KMH:
            out |= set(journeys)
            continue
        out |= {t for t, c in journeys.items() if sum(1 for s, _t in c if s in areas) >= AREA_SHARE * len(c)}
    return areas, out


def note_lines(dropped):
    """The sheet's "Also serving" lines for the booked routes S1 left off: one per operator and days."""
    by = {}
    for d in dropped or ():
        if d.get("onDemand"):
            by.setdefault((d.get("operator") or "", d.get("days") or ""), []).append(str(d["route"]))
    out = []
    for (op, days), routes in by.items():
        names = routes[0] if len(routes) == 1 else ", ".join(routes[:-1]) + " and " + routes[-1]
        out.append(f"{names}{f' ({op})' if op else ''}{f', {days}' if days else ''}: book before you travel")
    return out
