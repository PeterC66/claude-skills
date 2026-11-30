#!/usr/bin/env python3
"""publication_horizon.py -- is a route's last date a WITHDRAWAL, or only the date its
operator has published to?

A BODS registration carries an end date, and bootstrap_town.py's expiry rule (A5,
drop_undrawable rule 1) drops a service whose registration ends inside the next 28
days, because a leaflet lives on a noticeboard for months. That rule cannot tell two
different facts apart:

  * a route that is being WITHDRAWN: one of an operator's routes ends while the rest
    run on into the new year; and
  * an operator's PUBLICATION HORIZON: the operator publishes its whole network to a
    date and republishes before it, so EVERY route it runs ends on or about the same
    day, and none of them is going anywhere.

T4 (buses-data plan, 30 November 2026) found the second read as the first. In the
national feed of 27 November all 130 Go North East routes end between 18 and 25
December and Reading Buses' between 24 December and 1 January, so in the four weeks
before Christmas the rule dropped live trunk routes: Sonning Common lost the 25 to
Reading (302 journeys a week), Wooler the 464 and 267, and Castleside every service
it had. Measured over that feed, the two cases do not come near each other: where
an operator had a route ending inside 28 days, the share of its routes ending within
a fortnight of that date was 0.96 to 1.0 for Go North East (193 routes, counted by
name), Nottingham City
Transport, Reading Buses, Kent Country, Warrington's Own, Fastrack and Hotel Hoppa,
and 0.01 to 0.34 for every operator with a genuine one-off end (Stagecoach South
East's 0.01, Metroline's 0.04, a replacement-service agency's 0.34). Arriva Midlands
sat at 0.55.

THE RULE. A date is an operator's horizon when MORE THAN HALF of that operator's
routes in the feed end within WINDOW_DAYS of it, and the operator runs at least
MIN_ROUTES routes. "Routes" are route_ids and an operator is an agency NAME, not an
agency_id: BODS gives one operator several ids, and splitting it would split the
share. Below MIN_ROUTES the share cannot tell a horizon from a withdrawal (a
one-route operator's only route ending is 100% of its routes either way), so the
expiry rule stands as it was and the census in services_census.py is what then
says whether the town lost something.

A route that has ALREADY run out (its last date before today) is never kept by this:
a horizon in the past is a withdrawal that happened.
"""
import datetime

WINDOW_DAYS = 14
MIN_ROUTES = 3
SHARE = 0.5


def _d(s):
    s = str(s)
    return datetime.date(int(s[:4]), int(s[4:6]), int(s[6:8]))


def operator_route_ends(cur, operators):
    """{agency_name: [last date (YYYYMMDD) of each of its route_ids]} over the WHOLE
    feed, for the operators named. A route's last date is the later of its calendar
    rows' end_date and its calendar_dates additions, the same reading gtfs_query.py
    gives a service's validTo."""
    names = sorted({o for o in operators if o})
    if not names:
        return {}
    ph = ",".join("?" * len(names))
    last = {}
    for sql in (
        f"""SELECT a.agency_name, t.route_id, MAX(c.end_date)
            FROM agency a JOIN routes r ON r.agency_id=a.agency_id
            JOIN trips t ON t.route_id=r.route_id
            JOIN calendar c ON c.service_id=t.service_id
            WHERE a.agency_name IN ({ph}) GROUP BY a.agency_name, t.route_id""",
        f"""SELECT a.agency_name, t.route_id, MAX(cd.date)
            FROM agency a JOIN routes r ON r.agency_id=a.agency_id
            JOIN trips t ON t.route_id=r.route_id
            JOIN calendar_dates cd ON cd.service_id=t.service_id
            WHERE a.agency_name IN ({ph}) AND cd.exception_type='1'
            GROUP BY a.agency_name, t.route_id"""):
        for name, rid, end in cur.execute(sql, names):
            if end and (not last.get((name, rid)) or str(end) > last[(name, rid)]):
                last[(name, rid)] = str(end)
    out = {}
    for (name, _rid), end in last.items():
        out.setdefault(name, []).append(end)
    return out


def horizon_of(ends, valid_to):
    """(is_horizon, share, routes) for one operator's route ends and one date."""
    try:
        v = _d(valid_to)
        ds = [_d(e) for e in ends]
    except (TypeError, ValueError):
        return False, 0.0, len(ends or ())
    if not ds:
        return False, 0.0, 0
    near = sum(1 for e in ds if abs((e - v).days) <= WINDOW_DAYS)
    share = near / len(ds)
    return (len(ds) >= MIN_ROUTES and share > SHARE), share, len(ds)


def split_operators(operator):
    """gtfs_query.py joins a route's operators with ' / '."""
    return [o.strip() for o in str(operator or "").split(" / ") if o.strip()]


class Horizons(object):
    """Asked once per service; reads each operator's route ends from the feed once."""

    def __init__(self, cur):
        self.cur = cur
        self.cache = {}

    def at(self, operator, valid_to, today=None):
        """The horizon a service's `validTo` sits on, as a dict naming the operator,
        its share and its route count -- or None when it is not one (or has passed)."""
        today = today or datetime.date.today().strftime("%Y%m%d")
        if not valid_to or str(valid_to) < str(today):
            return None
        ops = split_operators(operator)
        need = [o for o in ops if o not in self.cache]
        if need:
            got = operator_route_ends(self.cur, need)
            for o in need:
                self.cache[o] = got.get(o, [])
        for o in ops:
            ok, share, n = horizon_of(self.cache[o], valid_to)
            if ok:
                return {"operator": o, "share": round(share, 2), "routes": n,
                        "windowDays": WINDOW_DAYS}
        return None

    def describe(self, h, valid_to):
        return (f"{h['operator']} publishes to about {valid_to}: {round(h['share'] * 100)}% of "
                f"its {h['routes']} routes in the feed end within {h['windowDays']} days of it, "
                f"so this is a publication horizon, not a withdrawal")
