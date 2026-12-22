#!/usr/bin/env python3
"""same_number.py -- is one route number here two different buses?

WHY. Wisbech has two 46s: Stagecoach East's goes to March and Lynx's to King's Lynn. gtfs_query.py
groups the feed by number before anything else sees it, so S1 held one 46 run by "Lynx / Stagecoach
East", gtfs_full_chains() drew the busier one, and the published sheet told readers that Lynx's 46 goes
to March (codebase review 7, R2 N53, 22 December 2026). index_guard.index_unique() was written to refuse
exactly this and could not fire, because its input was already grouped. So the question is asked HERE,
of the feed, where the operators are still apart, and of the same journeys the drawing is made from.

THE RULE. Two operators' buses of one number are different when, EACH measured against the other,
  * most of their calls (over APART_SHARE) are more than NEAR_KM from any stop the other calls at, or
  * at least END_SHARE of their journeys start or finish more than END_KM from any stop of the other.
Both must be true both ways round, so a joint service where one operator runs only the short journeys is
one bus. Buses are then grouped: two that both match a third are one service.

MEASURED on the national feed of 27 November 2026, 312 places: Salisbury's 66, run jointly, has 3% and 6%
of its calls apart and is one bus; Wisbech's 46s have 93% and 95%, Milton Keynes's X6s 92% and 82%.

ONE OPERATOR IS NEVER ASKED. Operators file a long route in halves, meeting in the town, under one number
(First's A, B and C at Wisbech, Stagecoach's 100 at Rye): of 25 such pairs nearly all were that.

It cannot draw the two buses apart; it refuses the town. Drawing both needs a key that is not the number
all the way through the engine.
"""
import math

import on_demand

NEAR_KM, APART_SHARE = 0.4, 0.5
END_KM, END_SHARE = 2.0, 0.5


def _km(a, b):
    return math.hypot((a[0] - b[0]) * 111.2, (a[1] - b[1]) * 111.2 * math.cos(math.radians(a[0])))


def _against(p, q, where):
    """(share of p's calls far from q's stops, share of p's journeys with an end far from them, that end)."""
    there = [where[s] for s in {s for seq in q for s in seq}]
    gap = {s: min(_km(where[s], t) for t in there) for s in {s for seq in p for s in seq}}
    calls = sum(n * len(seq) for seq, n in p.items())
    apart = sum(n * sum(1 for s in seq if gap[s] > NEAR_KM) for seq, n in p.items()) / calls
    ends, journeys = {}, 0
    for seq, n in p.items():
        far = max((seq[0], seq[-1]), key=lambda s: (gap[s], s))
        ends[far] = ends.get(far, 0) + n
        journeys += n if gap[far] > END_KM else 0
    return apart, journeys / sum(p.values()), max(ends, key=lambda s: (gap[s] > END_KM, ends[s], s))


def different(p, q, where):
    """Are these two operators' journeys, {stop tuple: how many}, two different buses?"""
    a, b = _against(p, q, where), _against(q, p, where)
    return min(a[0], b[0]) > APART_SHARE or min(a[1], b[1]) >= END_SHARE


def find(cur, numbers, town_stops):
    """[{route, buses: [{operators, journeys, to}]}] for each of `numbers` that is two or more buses
    calling at `town_stops`; `to` is the stop id of the end that tells that bus from the others."""
    zones, booked = on_demand.booked(cur)
    cur.execute("DROP TABLE IF EXISTS _same_number_stops")
    cur.execute("CREATE TEMP TABLE _same_number_stops(stop_id TEXT PRIMARY KEY)")
    cur.executemany("INSERT OR IGNORE INTO _same_number_stops VALUES (?)",
                    [(s,) for s in set(town_stops) - set(zones)])
    here = {}
    for tid, number, op in cur.execute(
            """SELECT DISTINCT t.trip_id, r.route_short_name, a.agency_name
               FROM stop_times st JOIN trips t ON t.trip_id=st.trip_id
               JOIN routes r ON r.route_id=t.route_id LEFT JOIN agency a ON a.agency_id=r.agency_id
               WHERE st.stop_id IN (SELECT stop_id FROM _same_number_stops)""").fetchall():
        if tid not in booked:
            here.setdefault(str(number), {}).setdefault(op or "", []).append(tid)
    out = []
    for number in sorted({str(n) for n in numbers}):
        by_op = here.get(number, {})
        if len(by_op) < 2:
            continue
        runs = {op: {} for op in sorted(by_op)}
        where = {}
        for op, trips in by_op.items():
            for tid in trips:
                seq = []
                for sid, la, lo in cur.execute(
                        "SELECT st.stop_id, s.stop_lat, s.stop_lon FROM stop_times st JOIN stops s "
                        "ON s.stop_id=st.stop_id WHERE st.trip_id=? ORDER BY CAST(st.stop_sequence AS INT)", (tid,)):
                    try:
                        where[sid] = (float(la), float(lo))
                    except (TypeError, ValueError):
                        continue
                    if sid not in zones:
                        seq.append(sid)
                if len(seq) > 1:
                    runs[op][tuple(seq)] = runs[op].get(tuple(seq), 0) + 1
        ops = [op for op in runs if runs[op]]
        groups = []
        for op in ops:
            same = [g for g in groups if any(not different(runs[op], runs[o], where) for o in g)]
            groups = [g for g in groups if g not in same] + [sorted(sum(same, [op]))]
        if len(groups) < 2:
            continue
        buses = []
        for g in sorted(groups):
            mine, others = {}, {}
            for op in ops:
                for seq, n in runs[op].items():
                    d = mine if op in g else others
                    d[seq] = d.get(seq, 0) + n
            buses.append({"operators": g, "journeys": sum(mine.values()), "to": _against(mine, others, where)[2]})
        out.append({"route": number, "buses": buses})
    return out


def lines(found, name):
    """What the refusal says, a line per number; `name` turns a stop id into a place."""
    return [f"{f['route']} is {len(f['buses'])} different buses: " + "; ".join(
        f"{' / '.join(b['operators'])}'s goes to {name(b['to'])}" for b in f["buses"]) for f in found]
