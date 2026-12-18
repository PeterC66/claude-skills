#!/usr/bin/env python3
"""Bootstrap a NEW town for make-bus-leaflet: from just a town name, derive the
setup that today is hand-found, and emit a DRAFT routes.json + a town_prefixes
entry + a human-readable report for approval.

What it derives (deterministically, no guessing where avoidable):
  * centre lat/lon + bbox        -- Nominatim geocode (override with --centre lat,lon;
                                     --offline requires it)
  * ATCO locality prefix(es)     -- dominant stop_id[:9] among in-town GTFS stops
  * anchor + anchorLabel         -- the in-town stop served by the most routes
                                    (the interchange / bus station)
  * services (routes/operators/days/termini/variants/shape) -- gtfs_query (BODS)
  * a Tol-Bright palette + textOn assigned one colour per route
  * DRAFT external[] spokes      -- per route, the farthest in-town-trip stop +
                                    a real bearing from the anchor (radial seed)
  * candidate linear features    -- river/canal/railway/primary-road names from OSM

It does NOT finalise anything subjective (palette choice, external stop chains,
which features/POIs to include). Those stay human-approved, as the skill requires.
The draft is a starting point for S1->S3, not a shipped config.

Usage:
  python bootstrap_town.py "Huntingdon" [--region Cambridgeshire] [--centre LAT,LON]
       [--radius-km 1.6] [--db PATH] [--out DIR]
Region-agnostic: --db / $CAMBS_GTFS_DB selects the dataset; --region only tunes
the geocode string + report. Any town whose stops are in the dataset works.
"""
import sqlite3, sys, json, argparse, os, re, urllib.request, urllib.parse, math, time, datetime

HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gtfs_query  # reuse the BODS facts query
import gtfs_regions
import overpass_fetch
import on_demand
import publication_horizon

TOL_BRIGHT=["#4477AA","#EE6677","#228833","#CCBB44","#66CCEE","#AA3377","#EE7733","#BBBBBB"]
LIGHT={"#CCBB44","#66CCEE","#BBBBBB","#EE7733"}   # need dark badge text
# A drafted feature label's colour, by type: blue for water only (see the features
# block below; a road has no entry because it is named with a road-sign box).
FEATURE_LABEL_COLOUR={"river":"#7fb0d8","canal":"#7fb0d8","railway":"#555555"}
UA={"User-Agent":"make-bus-leaflet/1.0 (bootstrap_town)"}

# A15 -- poi.tidy PROMOTED FROM THE ESTATE, not invented here. Counted over the ten
# shipped S3 configs on 2026-09-22: " School$" 9 towns, " Primary School$" 6,
# " Junior School$" 6, " Church of England Primary School$" 5, " Academy$" 4,
# " Infant School$" 3. Every rule below is one at least three towns had already
# written out by hand; the tail of one-town rules (" Interchurch Academy$",
# " Combined School$", …) stays per-town, because it is a local name and not a
# convergence. The drafter used to write the last rule only, so five towns had to
# re-type the other five. ORDER IS LOAD-BEARING: poi_select.js applies these in
# array order, each replace mutating the name, so the long patterns must precede
# the short ones. Put " School$" first and "Hartford Church of England Primary
# School" comes out as "Hartford Church of England Primary" -- the later, better
# rule can no longer match what the earlier one already ate. OA-436.
POI_TIDY=[[" Church of England Primary School$"," C of E Primary"],
          [" Primary School$"," Primary"],
          [" Junior School$"," Junior"],
          [" Infant School$"," Infants"],
          [" Academy$",""],
          [" School$",""]]

# A15 -- the anchor's name, town-qualified. NaPTAN calls St Ives' interchange
# "Bus Station" and March's "Town Centre": true of a hundred towns, and printed on
# the sheet as the name of THIS one's. Huntingdon and March both had the town typed
# in by hand. Qualify only a BARE generic -- Wisbech's "Horse Fair Bus Station" and
# Beaconsfield's "Old Town" already say which place they are, and prefixing those
# would produce "Wisbech Horse Fair Bus Station", which no sign in Wisbech says.
_GENERIC_ANCHOR=re.compile(
    r"^(?:the\s+)?(?:bus\s*st(?:atio)?n|bus\s*stn|interchange|bus\s*interchange"
    r"|town\s*centre|city\s*centre|railway\s*station|train\s*station|station)$", re.I)

def qualify_anchor(name, town):
    """"Bus Station" -> "St Ives Bus Station"; anything already distinctive, unchanged."""
    if not name or not town:
        return name
    if not _GENERIC_ANCHOR.match(name.strip()):
        return name
    if town.lower() in name.lower():
        return name
    return f"{town} {name.strip()}"

def geocode(name, region):
    q=", ".join([p for p in [name, region, "UK"] if p])
    url="https://nominatim.openstreetmap.org/search?"+urllib.parse.urlencode(
        {"q":q,"format":"json","limit":1,"addressdetails":1})
    req=urllib.request.Request(url, headers=UA)
    d=json.load(urllib.request.urlopen(req, timeout=30))
    if not d: raise SystemExit(f"Nominatim found nothing for {q!r}")
    r=d[0]; bb=[float(x) for x in r["boundingbox"]]  # [south, north, west, east]
    return {"lat":float(r["lat"]),"lon":float(r["lon"]),
            "bbox":{"s":bb[0],"n":bb[1],"w":bb[2],"e":bb[3]},
            "display":r.get("display_name","")}

def _km(la1,lo1,la2,lo2):
    dla=math.radians(la2-la1); dlo=math.radians(lo2-lo1)
    a=math.sin(dla/2)**2+math.cos(math.radians(la1))*math.cos(math.radians(la2))*math.sin(dlo/2)**2
    return 6371*2*math.asin(math.sqrt(a))

def _bearing(la1,lo1,la2,lo2):
    y=math.sin(math.radians(lo2-lo1))*math.cos(math.radians(la2))
    x=(math.cos(math.radians(la1))*math.sin(math.radians(la2))
       -math.sin(math.radians(la1))*math.cos(math.radians(la2))*math.cos(math.radians(lo2-lo1)))
    return (math.degrees(math.atan2(y,x))+360)%360

def in_town_stops(cur, lat, lon, km):
    rows=cur.execute("SELECT stop_id,stop_name,stop_lat,stop_lon FROM stops WHERE stop_lat<>'' AND stop_lon<>''").fetchall()
    out=[]
    for sid,nm,la,lo in rows:
        try:
            if _km(lat,lon,float(la),float(lo))<=km: out.append((sid,nm,float(la),float(lo)))
        except ValueError: pass
    return out

def dominant_prefixes(stops):
    from collections import Counter
    # Region-agnostic: pick the dominant NaPTAN ATCO AREA (first 4 chars) among the
    # in-radius stops, then the dominant 9-char block within it — so a town in ANY
    # county works (Cambs 0500/0570, Bucks 0400, …) and a few cross-border minority
    # stops don't skew the prefix. (Was hardcoded to 0500/0570 with an all-stops
    # fallback; that only worked out-of-county by luck of the fallback.)
    top_area=Counter(s[0][:4] for s in stops).most_common(1)[0][0]
    c=Counter(s[0][:9] for s in stops if s[0].startswith(top_area))
    if not c: c=Counter(s[0][:9] for s in stops)
    tot=sum(c.values()); keep=[p for p,n in c.most_common() if n/tot>=0.12]
    return keep or [c.most_common(1)[0][0]], c.most_common(8)

def pick_anchor(cur, stops, centre=None, radius_km=None):
    """The interchange / bus station: prefer a stop NAMED like a bus
    station/interchange with many routes; else the stop hit by the most routes.

    Both are looked for in the INNER HALF of the radius first -- the stops within
    radius_km/2 of `centre` -- and the whole circle is used only if no stop there
    is served at all. Every tie goes to the stop nearest the centre.

    Until 2026-11-28 the whole circle competed and ties fell to sqlite row order.
    Yatton (centre on its High Street, radius 1.6 km) was anchored on Old Weston
    Road, NaPTAN locality Congresbury, 1.57 km out: six A370 stops on the circle's
    edge carried X1, X1a and X11 -- three short names, two services -- against
    two at every stop in Yatton itself, and the six-way tie was settled by row
    order. Measured over the Phase 1b sample of 30 towns, the anchor sat 1.2 km or
    more from the centre in 11, and in 9 of those NaPTAN puts it in a neighbouring
    locality (Congresbury, Platt Bridge, Ripponden, Spondon, East Boldon, The Fens,
    St Blazey, Bebside; and Wednesbury Bus Station for Darlaston, which is why the
    NAMED preference is held to the inner half too).
    The anchor centres the internal sheet and roots every drafted spoke, so a
    busy stop on the rim of the circle is the wrong answer however busy it is.

    With no centre (no caller does this) the whole circle competes and ties go
    to stop_id, so the answer at least does not depend on row order.

    Routes are counted per STAND GROUP (stand_groups), not per stop, since
    2026-11-29: a bus station split over stands is one place a reader boards,
    and counted stand by stand it loses to any single busy stop nearby. The
    anchor is the group's busiest stand; `stands` says how many it stands for.
    Groups are ordered by routes, then by stands (three or more), then by
    nearness to the centre."""
    import re
    ids=[s[0] for s in stops]; ph=",".join("?"*len(ids))
    pairs=cur.execute(f"""SELECT DISTINCT st.stop_id, r.route_short_name
        FROM stop_times st JOIN trips t ON t.trip_id=st.trip_id
        JOIN routes r ON r.route_id=t.route_id
        WHERE st.stop_id IN ({ph})""", ids).fetchall()
    if not pairs: return None
    served={}
    for sid,route in pairs: served.setdefault(sid,set()).add(route)
    meta={s[0]:s for s in stops}
    rows,stands,dist=_rank_groups(served,meta,centre)
    pool=rows
    if centre is not None and radius_km:
        pool=[r for r in rows if dist(r[0])<=radius_km/2] or rows
    sid,n,named=_prefer_named(pool,meta)
    m=meta[sid]
    return {"atco":sid,"name":m[1],"routes":n,"lat":m[2],"lon":m[3],
            "namedStation":named,"stands":stands[sid]}

def rank_hubs(stops, served, centre, reach_km):
    """The same choice for centre_check.py's rule 8, which counts routes its own way: (the hub of
    these stops, the busiest of them within reach_km of the centre or None). `served` is
    {stop: its routes}, and a stop missing from it has none."""
    meta={s[0]:s for s in stops if served.get(s[0])}
    rows,_stands,dist=_rank_groups({s:set(served[s]) for s in meta},meta,centre,2)
    def row(sid,n): return {"atco":sid,"name":meta[sid][1],"lat":meta[sid][2],"lon":meta[sid][3],"routes":n}
    sid,n,_named=_prefer_named(rows,meta)
    return row(sid,n), next((row(*r) for r in rows if round(dist(r[0]),2)<=reach_km),None)

def _rank_groups(served, meta, centre, places=9):
    """Stand groups best first, [(stop, routes)], with {stop: stands} and the distance used.
    Distances equal to `places` decimals of a kilometre tie, and go to the stop id."""
    def dist(sid):
        if centre is None: return 0.0
        return _km(centre[0],centre[1],meta[sid][2],meta[sid][3])
    # A bus station split over stands is ONE stop: score each stand group on the
    # union of its routes, and stand it for its busiest member (ties to the centre).
    rows=[]
    for members in stand_groups([meta[s] for s in served]):
        union=set().union(*(served[m] for m in members))
        rep=min(members,key=lambda m:(-len(served[m]),dist(m),m))
        rows.append((rep,len(union),len(members)))
    stands={r[0]:r[2] for r in rows}
    # On equal routes the group with more stands is the interchange: Folkestone's
    # bus station (five stands) and its railway station (three stops round the
    # forecourt) both carry the same 18 routes, and nearness to a centre that is
    # itself a median of stops is the weaker witness. Only three or more stands
    # make an interchange: two are the two sides of a street, and preferring the
    # pair moved Chard's anchor off Boden Street to St Mary's Church.
    def hub(k): return k if k>=3 else 1
    return [(sid,n) for sid,n,_k in sorted(rows,key=lambda r:(-r[1],-hub(r[2]),round(dist(r[0]),places),r[0]))],stands,dist

def _prefer_named(pool, meta):
    """(stop, routes, was it preferred for its name) from groups ranked best first."""
    STN=re.compile(r"bus\s*st(?:atio)?n|interchange|bus\s*stn", re.I)
    # candidates named like a station, with at least half the pool's max route count
    nmax=pool[0][1]
    named=[(sid,n) for sid,n in pool if STN.search(meta[sid][1] or "") and n>=max(2,nmax*0.5)]
    return (*(named[0] if named else pool[0]),bool(named))

def chosen_anchor(cur, stops, atco, centre, radius_km):
    """The stop the centre check or a person chose (--anchor), or pick_anchor's when there is none,
    or when no bus calls at it any more: a hand file outlives a bus stop."""
    if atco:
        got=pick_anchor(cur,[s for s in stops if s[0]==atco]) if any(s[0]==atco for s in stops) else None
        if got: return got
        print(f"  WARNING: the chosen root stop {atco} has no bus in this feed, so the build picks one")
    return pick_anchor(cur,stops,centre,radius_km)

STAND_KM=0.15
# "Stand A", "Bay 12", "Setdown Stand Z", "Stance 3" at the END of a stop name (naptan_build.py STAND_RE)
STAND_SUFFIX=re.compile(r"\s+(?:set\s*-?\s*down\s+)?(?:stop|stand|bay|gate|platform|stance|berth)\s*(?:[0-9]{1,3}[a-z]?|[a-z]{1,2})$")

def stand_groups(stops, link_km=STAND_KM):
    """Stops that share a name and lie within `link_km` of another member, chained:
    the stands of one bus station, or the two sides of one street. Each group is a
    list of stop_ids; a stop with no partner is a group of one.

    Folkestone bus station is six stands named "Middelburg Square" (F1 to F6,
    0.18 km end to end, each within 0.09 km of the next), carrying 18 routes
    between them and at most nine at one stand; counted stop by stop it lost to
    Folkestone Central station's single Stop B with fourteen, and the T2 sheet of
    2026-11-29 (buses-data, Phase 1) was drawn round the railway station with the
    town centre in a corner. 150 m chains the stands and stays short of the next
    stop of the same name along a street, which is usually 300 m or more away.

    The name is compared WITHOUT its stand designator: Durham bus station's stands
    are named "Bus Station Stand A" to "L", so compared whole each was a group of
    one, and the bus station lost to Aykley Heads, a single stop with 22 routes
    (buses-data plan, after the fourth sample, 30 Nov 2026). STAND_SUFFIX is
    naptan_build.py's stand-code pattern held at the end of the name."""
    def key(nm): return STAND_SUFFIX.sub("", " ".join((nm or "").lower().split()))
    by={}
    for s in stops: by.setdefault(key(s[1]),[]).append(s)
    out=[]
    for _nm,ss in sorted(by.items()):
        left=sorted(ss,key=lambda s:s[0])
        while left:
            grp=[left.pop(0)]; i=0
            while i<len(grp):
                a=grp[i]; near=[b for b in left if _km(a[2],a[3],b[2],b[3])<=link_km]
                for b in near: left.remove(b); grp.append(b)
                i+=1
            out.append([s[0] for s in grp])
    return out

# The expiry rule's reason begins with this, and no other drop's does: draft_town.py flags such a
# drop `expiring` in the S1 record, and services_census.py may leave a minor one off with a note
# rather than refuse the town (engine 1.2.12, buses-data plan item 15).
EXPIRING="its registration "

BOOKED=("it runs only when somebody books it -- the feed files it as a string of 'Demand Responsive "
        "Area' stops, not a road a bus follows, so it is named in the map's note and not drawn.")


def drop_undrawable(cur, services, stops, expiring_days, radius_km, centre=None, serve_km=None, today=None):
    """A5 -- the services a draft should never have carried, all read off GTFS.

    Returns (kept, [(route, why), ...]); draft_town.py writes both into the S1
    record, the kept as `services[]` and the dropped as `notOnLeaflet[]`.

    NOTHING here is a judgement about whether a route is WORTH drawing. Huntingdon's
    400 is a real Dews Mon-Fri service calling at the bus station nine ways with a
    registration good to June 2027, and Wisbech's X46 runs to May 2027; the live
    sheets carry neither, and no rule reading GTFS can say why. Those are decisions
    a person makes and writes into `notOnLeaflet[]` with a reason (Peter, 2026-09-22).
    These are the cases where the FEED ITSELF says the route does not belong on a
    sheet for this town.

    1. THE REGISTRATION HAS RUN OUT, or is about to. `validTo` is the last date any
       calendar row of this route's town-serving trips covers. Whippet's 101 was
       drafted onto St Ives and Huntingdon (and three places, and St Ives Bus
       Station) on 2026-09-22 with a `validTo` of 2026-09-13 -- nine days in the
       PAST. A leaflet is printed and lives on a noticeboard for months; a service
       whose registration ends inside the next four weeks is not one a reader can
       use. The margin is wide because the gap is wide: measured across the three
       towns drafted that day, every route anybody kept had 252 days left and the
       only two dropped had -9. There is no case anywhere near the line.

    2. NO STOP INSIDE THE TOWN RADIUS. gtfs_query selected on the ATCO prefix until
       T4 (buses-data plan, 30 Nov 2026), which is a NaPTAN administrative block and
       not a circle -- so a route could qualify on a stop the town's own radius
       excludes. main() now selects on the circle itself, so this rule drops nothing
       there and stays as the guard for any caller that still passes prefixes. The place drafter's 18A is the
       measured case (nearest stop 12.9 km from the place, drafted onto two St
       Neots places); the town half of it is this guard, and on a town whose
       prefix block sits inside its radius it is expected to drop nothing at all.
       That is the correct outcome for a guard, not a reason to leave it out.

    3. IT ONLY GRAZES THE RIM. A stop inside the circle is not a stop in the town:
       the circle is a search radius, and a trunk road passing a village picks up
       its outermost quarter. Yatton (buses-data Phase 1b, 28 Nov 2026, after
       claude-skills #412) drafted the X1 and X1a as "Yatton - Bristol /
       Weston-super-Mare" because they call at Tesco in Congresbury, 1.45 km from
       Yatton's centre on a 1.6 km circle; neither enters Yatton. So a route must
       call within `serve_km` of `centre`, three quarters of the radius by default.
       The line was read off the 30-town Phase 1b sample, not chosen: at 1.2 km it
       keeps every route that calls in the town's own NaPTAN locality (Ferndown's
       704 at 1.11, Gerrards Cross's 808 at 0.98, Darlaston's 11 and 79 at 0.84),
       bar Borrowash's IF, whose stops are all in Spondon, and drops 23 that touch
       only the outer quarter -- among them East Rainton's 454,
       the one route its external drew, and nine in Cleadon. Half the radius, the
       line #412 uses for the anchor, would have dropped those four as well. With
       no centre (no caller does this) the rule is off; --serve-km at or past
       --radius-km turns it off too.

    4. IT IS A BUS YOU BOOK. Every journey that calls here is a dial-a-ride, filed as a
       string of dummy stops (on_demand.py). A line drawn through them is a route no bus
       runs, so it is left off, and draft_town.py names it in the "Also serving" note.
    """
    today=today or time.strftime("%Y%m%d")
    horizon=(None if expiring_days<0
             else (datetime.datetime.strptime(today,"%Y%m%d")
                   +datetime.timedelta(days=expiring_days)).strftime("%Y%m%d"))
    in_radius={s[0] for s in stops}
    reach=(radius_km*0.75 if serve_km is None else serve_km)
    dist={}
    if centre is not None:
        dist={s[0]:_km(centre[0],centre[1],s[2],s[3]) for s in stops}
    name={s[0]:s[1] for s in stops}
    published=publication_horizon.Horizons(cur)
    areas,booked=on_demand.booked(cur)
    kept,dropped=[],[]
    for s in services:
        vt=s.get("validTo")
        if horizon and vt and str(vt)<horizon:
            # 1a. ...UNLESS THE DATE IS THE OPERATOR'S, NOT THE ROUTE'S. An operator that
            # publishes its network to a date ends every route on it; T4 (buses-data,
            # 30 Nov 2026) lost Sonning Common's 25 and Wooler's 464 and 267 that way,
            # and all of Castleside. See publication_horizon.py for the rule and the
            # measurement it was read off.
            h=published.at(s.get("operator"), vt, today)
            if h:
                print(f"  KEPT {s['route']}: its registration ends {vt}, but "
                      f"{published.describe(h, vt)}")
            else:
                when="ran out on" if str(vt)<today else "runs out on"
                dropped.append((s["route"],
                    f"{EXPIRING}{when} {vt} -- inside the {expiring_days}-day horizon "
                    f"from today ({today}), and not at a date most of its operator's routes end "
                    f"on. Use --expiring-days -1 to draft it anyway."))
                continue
        rids=[x[0] for x in cur.execute(
            "SELECT route_id FROM routes WHERE route_short_name=?",(s["route"],)).fetchall()]
        if rids:
            ph=",".join("?"*len(rids))
            # the town's in-radius stop list runs to hundreds, so pull the route's
            # own stop set once and intersect in Python rather than build that IN-list
            called={x[0] for x in cur.execute(
                f"SELECT DISTINCT st.stop_id FROM trips t JOIN stop_times st ON st.trip_id=t.trip_id "
                f"WHERE t.route_id IN ({ph})",rids).fetchall()}
            if not (called & in_radius):
                dropped.append((s["route"],
                    f"no stop within {radius_km} km of the centre -- it qualified on the "
                    f"ATCO prefix alone. Widen --radius-km if the town really reaches it."))
                continue
            if dist and reach < radius_km:
                near=min(called & in_radius, key=lambda x:(dist[x],x))
                if dist[near] > reach:
                    dropped.append((s["route"],
                        f"it only grazes the rim -- its nearest stop, {name.get(near) or near} "
                        f"({near}), is {dist[near]:.2f} km from the centre, beyond the "
                        f"{reach:g} km a service must reach to be this town's, so it never "
                        f"enters the town. Use --serve-km {dist[near]+0.05:.2f} to draft it anyway."))
                    continue
            # asked only of a number some zone-calling route bears: `called` is national
            if called & areas and not any(
                    x in in_radius and x not in areas and t not in booked for x,t in cur.execute(
                        f"SELECT st.stop_id, st.trip_id FROM trips t JOIN stop_times st ON st.trip_id=t.trip_id "
                        f"WHERE t.route_id IN ({ph})",rids)):
                dropped.append((s["route"],BOOKED))
                continue
        kept.append(s)
    return kept,dropped


def route_far_stop(cur, route_ids, town_ids, clat, clon):
    """Farthest in-town-serving-trip stop from centre, for a draft external spoke."""
    ph=",".join("?"*len(route_ids)); tph=",".join("?"*len(town_ids))
    tids=[x[0] for x in cur.execute(f"""SELECT DISTINCT t.trip_id FROM trips t
        JOIN stop_times st ON st.trip_id=t.trip_id
        WHERE t.route_id IN ({ph}) AND st.stop_id IN ({tph}) LIMIT 40""", route_ids+town_ids)]
    far=None
    for tid in tids:
        for nm,la,lo in cur.execute("""SELECT s.stop_name,s.stop_lat,s.stop_lon
            FROM stop_times st JOIN stops s ON s.stop_id=st.stop_id WHERE st.trip_id=?
            ORDER BY CAST(st.stop_sequence AS INT)""",(tid,)):
            try: d=_km(clat,clon,float(la),float(lo))
            except (ValueError,TypeError): continue
            if not far or d>far[0]: far=(d,nm,float(la),float(lo))
    return far

def osm_note(state):
    """The line the report prints when no linear feature was suggested. THREE states.

    Until 2026-09-17 this was one string -- `- (none found / skipped)` -- printed
    identically whether OSM answered and the bbox holds no river, whether
    --no-osm meant OSM was never asked, or whether both Overpass endpoints
    failed and the question could not be put at all. A refusal read as an
    absence measures the instrument instead of the subject, and here it costs
    the reviewer the one fact that would make them re-run: an empty features[]
    is a finding about the town in the first case and says nothing at all in
    the third.
    """
    if state=="skipped":
        return "- (skipped: --no-osm was given, so OSM was never asked about this town)"
    if state=="refused":
        return ("- COULD NOT LOOK: every Overpass try failed, so OSM has NOT been asked "
                "-- a refusal, not an absence. Re-run before treating an empty features[] as "
                "a finding about this town.")
    return "- (none found: OSM answered, and the bbox holds no river, canal, railway or A-road)"

# THE BOUNDARY QUESTION (buses-data OA-416, 2026-09-24). Soham sits a few miles
# from Suffolk, and Peter asked whether anything could have been missed for that
# reason. Nothing had been, but only four separate reads could say so, and no
# build had ever been told to make them: the feed is one BODS region filtered to
# its own ATCO areas, bustimes and the red team are county-blind, and a
# neighbouring council's own bus pages and community-transport list are read by
# nobody unless somebody thinks to. So the draft now names every other council
# area within reach of the town, and the report tells the reviewer what to read
# for each one before S1 is done. It is a prompt to look, never a finding.
BOUNDARY_NEAR_KM = 10.0

def boundary_areas(naptan_db, lat, lon, town_km, near_km=BOUNDARY_NEAR_KM, gtfs_cur=None):
    """Which NaPTAN ATCO areas (the first three digits of an ATCO code, one per
    council) have stops within `near_km` of the centre, and within `town_km`.

    Returns (state, rows). `state` is "read", or "no-register" when the NaPTAN
    sqlite is absent -- kept apart as osm_note keeps its states, because "no other
    council nearby" and "the register was never opened" must not print the same
    line. Each row: {area, inTown, near, places, inFeed}, town stops first, then
    most stops. `places` is up to three locality names, nearest first, so the
    reader can recognise the council without a name table. `inFeed` counts that
    area's stops in this region's GTFS (None when no cursor is given): zero means
    no journey that calls there is in the dataset at all.
    """
    if not naptan_db or not os.path.exists(naptan_db):
        return "no-register", []
    con = sqlite3.connect(naptan_db)
    try:
        rows = con.execute("SELECT ATCOCode, LocalityName, lat, lon FROM naptan").fetchall()
    finally:
        con.close()
    areas = {}
    for atco, loc, la, lo in rows:
        try: la, lo = float(la), float(lo)
        except (TypeError, ValueError): continue
        d = _km(lat, lon, la, lo)
        if d > near_km: continue
        key = str(atco)[:3]
        a = areas.setdefault(key, {"area": key, "inTown": 0, "near": 0, "_loc": {}})
        a["near"] += 1
        if d <= town_km: a["inTown"] += 1
        if loc and (loc not in a["_loc"] or d < a["_loc"][loc]): a["_loc"][loc] = d
    out = []
    for a in areas.values():
        a["places"] = [n for n, _ in sorted(a.pop("_loc").items(), key=lambda kv: kv[1])[:3]]
        a["inFeed"] = None
        if gtfs_cur is not None:
            a["inFeed"] = gtfs_cur.execute(
                "SELECT COUNT(*) FROM stops WHERE stop_id LIKE ?", (a["area"] + "%",)).fetchone()[0]
        out.append(a)
    out.sort(key=lambda a: (-a["inTown"], -a["near"], a["area"]))
    return "read", out

def boundary_section(state, rows, town_km, near_km=BOUNDARY_NEAR_KM, naptan_db=None):
    """The report lines for boundary_areas()'s answer."""
    L = [f"\n## Boundary check -- other council areas within {near_km:g} km"]
    if state == "no-register":
        L.append(f"- NOT CHECKED: no NaPTAN register at {naptan_db or '(none given)'}, so this "
                 "is a refusal, not an absence. Build it with naptan_build.py and re-run.")
        return L
    if not rows:
        L.append(f"- NOT CHECKED: the NaPTAN register holds no stop within {near_km:g} km, "
                 "which says more about --centre than about the town.")
        return L
    home = rows[0]
    L.append(f"- This town's own stops (within {town_km:g} km): " +
             (", ".join(f"area {r['area']} x{r['inTown']}" for r in rows if r["inTown"]) or "none"))
    split = [r for r in rows[1:] if r["inTown"]]
    for r in split:
        L.append(f"- !! {r['inTown']} of this town's OWN stops are coded in area {r['area']} "
                 f"({', '.join(r['places'])}), not area {home['area']}. The region dataset keeps a "
                 "journey only if it calls at a kept ATCO prefix: confirm these stops are served in "
                 "the feed, and add the area to --keep-prefixes if they are not.")
    others = [r for r in rows[1:] if not r["inTown"]]
    if not others and not split:
        L.append(f"- No other council area within {near_km:g} km. Nothing more to ask.")
        return L
    for r in others:
        feed = "" if r["inFeed"] is None else (
            f"; {r['inFeed']} of its stops are in this region's feed" if r["inFeed"]
            else "; NONE of its stops are in this region's feed")
        L.append(f"- Area {r['area']} ({', '.join(r['places'])}): {r['near']} stops within "
                 f"{near_km:g} km{feed}")
    L.append("Before S1 is done, for EACH area above: (1) search that council's own bus pages "
             "and its community-transport and demand-responsive lists for this town; (2) read "
             "bustimes.org's locality page, which does not stop at a county line; (3) if that "
             "area's stops are NOT in this feed, its operators may publish to another BODS region, "
             "so check whether any of its services call here. Record the answer in the S1 notes, "
             "including when it is 'nothing missed'. See references/s1-services.md, "
             "'Near a council boundary'.")
    return L

def overpass_features(bbox):
    """Returns (ranked, reached). `reached` is False when no endpoint answered.

    The second value is what `osm_note` turns into a sentence: without it the
    caller cannot tell an empty list from an unanswered question.
    """
    s,w,n,e=bbox["s"],bbox["w"],bbox["n"],bbox["e"]
    box=f"{s},{w},{n},{e}"
    ql=f"""[out:json][timeout:40];(
      way["waterway"="river"]({box});
      way["waterway"="canal"]({box});
      way["railway"="rail"][!"service"]({box});
      way["highway"~"^(trunk|primary)$"]["ref"]({box});
    );out geom;"""
    # No element cap and geometry out (plan C16 item 8, engine 1.2). `out tags 60` kept
    # the sixty lowest-numbered ways -- the order Overpass and osm_local.py both answer
    # in -- so in a town of many short road ways a river could simply not be in the
    # answer: Huntingdon's candidates had no River Great Ouse. The geometry lets water
    # be ranked by how much of it is in the box rather than by how many ways it is cut into.
    # OA-339: two tries lost seven towns in eight on a bad afternoon; the shared
    # helper retries across three hosts. The refusal stays a refusal, not a raise:
    # this list is a SUGGESTION for a reviewer, and osm_note says it could not look.
    try: d=overpass_fetch.fetch(ql,timeout=60,label="candidate features")
    except overpass_fetch.OverpassUnreachable: return [], False
    feats={}
    for el in d.get("elements",[]):
        t=el.get("tags",{})
        if t.get("waterway")=="river": k,typ,lab=("river","river",t.get("name","River"))
        elif t.get("waterway")=="canal": k,typ,lab=("canal","canal",t.get("name","Canal"))
        elif t.get("railway")=="rail": k,typ,lab=("railway","railway",t.get("name","Railway"))
        elif t.get("highway") in ("trunk","primary"): k,typ,lab=(t.get("ref","road").replace(" ","").lower(),"road",t.get("ref","A-road"))
        else: continue
        feats.setdefault((typ,lab),{"key":k,"type":typ,"label":lab,"n":0,"km":0.0})
        feats[(typ,lab)]["n"]+=1
        g=[p for p in el.get("geometry") or [] if p]
        for a_,b_ in zip(g,g[1:]):
            if all(s<=p["lat"]<=n and w<=p["lon"]<=e for p in (a_,b_)):
                feats[(typ,lab)]["km"]+=_km(a_["lat"],a_["lon"],b_["lat"],b_["lon"])
    for f in feats.values(): f["km"]=round(f["km"],2)
    ranked=sorted(feats.values(),key=lambda f:-f["n"])
    return ranked, True

WATER_MIN_KM = 0.5   # plan C16 item 8: water a reader would see

def pick_features(ranked, n=3):
    """The linear features a draft draws, chosen by KIND before count -> list (plan C16 item 8).

    Ranked by number of OpenStreetMap ways alone, roads and railways won every slot: both are
    cut into many short ways and a river into few, so Huntingdon's draft drew the railway and
    two A-roads and not the River Great Ouse, which the hand-built map draws along its foot.
    A reader steers by water and rail; a main road is drawn and signed by the road skeleton
    in any case (engine 1.0.2). So: the largest water feature, then every railway candidate
    (distinct_feature_keys() in draft_town.py draws every running line under the first and
    names each named one), then roads by count, to n. Where a
    named line exists the unnamed "Railway" is dropped: the first railway's query already
    draws every running line in the box, so the generic entry added only a slot and no name."""
    # water by length in the box, a named river or canal before an unnamed one ("River"
    # matches no way when queried by name, and draft_town.py drops it): Alconbury Brook's
    # two short ways are not the River Great Ouse
    # -- and only water a reader would see: half a kilometre in the box. ONE water feature: a
    # second gave Binnimoor Drain, Twenty Foot Drain and Whittlesey Dyke as scraps at the sheet's
    # edge on the twelve towns, and took the slot that drew Chatteris' A142 ring road. A
    # candidate with no geometry (km absent) is not held to the floor, as before 1.2.
    water=sorted([f for f in ranked if f["type"] in ("river","canal") and f.get("km",WATER_MIN_KM)>=WATER_MIN_KM],
                 key=lambda f:(f["label"] in ("River","Canal"),-f.get("km",0),-f["n"]))
    rails=[f for f in ranked if f["type"]=="railway"]
    roads=[f for f in ranked if f["type"]=="road"]
    # a NAMED railway is a line's name only when there is some of it: OpenStreetMap also names
    # a bridge's way ("Brampton Lane Bridge", 60 m of the East Coast Main Line at Huntingdon)
    rails=[f for f in rails if f["label"]!="Railway" and f.get("km",WATER_MIN_KM)>=WATER_MIN_KM] or rails[:1]
    out=water[:1]+rails
    out+=roads[:max(0,n-len(out))]
    return out[:n]

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("town")
    ap.add_argument("--region",default="Cambridgeshire")
    ap.add_argument("--centre",help="override geocode: 'lat,lon'")
    ap.add_argument("--anchor",default=None,
                    help="the ATCO code of the stop to root the sheet on, chosen with the centre; "
                         "without it, or when no bus calls there, pick_anchor chooses")
    ap.add_argument("--radius-km",type=float,default=1.6)
    ap.add_argument("--expiring-days",type=int,default=28,
                    help="A5: drop a service whose GTFS registration ends within this "
                         "many days of today. 0 drops only the ones that have already "
                         "run out; a negative number turns the rule off and drafts "
                         "every service the feed carries.")
    ap.add_argument("--serve-km",type=float,default=None,
                    help="a service must call at a stop within this many km of the centre to be "
                         "this town's; one that only grazes the rim of the circle goes to "
                         "notOnLeaflet[]. Default three quarters of --radius-km. See "
                         "bootstrap_town.py's drop_undrawable().")
    ap.add_argument("--db", default=None,
                   help="this region's sqlite. NO DEFAULT - every region is treated the same (see _gtfs/regions.json); $GTFS_DB also works.")
    ap.add_argument("--out",default=".")
    ap.add_argument("--no-osm",action="store_true",help="skip the Overpass feature suggestion")
    ap.add_argument("--naptan",default=None,
                    help="NaPTAN stop register for the boundary check; defaults to naptan.sqlite beside --db")
    ap.add_argument("--osm-db",default=None,
                    help="a local OSM index (osm_index.py): the feature suggestion is asked of it, "
                         "in the same query, instead of Overpass")
    ap.add_argument("--offline",action="store_true",
                    help="reach no host at all (buses-data plan T3a): needs --osm-db (unless --no-osm) "
                         "and --centre, since the only geocoder is Nominatim")
    a=ap.parse_args()
    if a.offline:
        if not a.centre:
            raise SystemExit("--offline needs --centre: the only geocoder this script has is Nominatim")
        if not a.no_osm and not a.osm_db:
            raise SystemExit("--offline needs --osm-db (or --no-osm): the feature suggestion asks OpenStreetMap")
        overpass_fetch.forbid_network()
    if a.osm_db:
        overpass_fetch.use_local(a.osm_db)
    # No default region: resolve --db / $GTFS_DB, or fail listing the built regions.
    a.db = gtfs_regions.resolve_db(a.db)
    try: sys.stdout.reconfigure(encoding="utf-8")   # Windows console is cp1252 by default
    except Exception: pass
    os.makedirs(a.out,exist_ok=True)

    if a.centre:
        la,lo=[float(x) for x in a.centre.split(",")]
        geo={"lat":la,"lon":lo,"bbox":{"s":la-0.02,"n":la+0.02,"w":lo-0.03,"e":lo+0.03},"display":"(manual centre)"}
    else:
        geo=geocode(a.town,a.region)
    con=sqlite3.connect(a.db); cur=con.cursor()
    stops=in_town_stops(cur,geo["lat"],geo["lon"],a.radius_km)
    if not stops: raise SystemExit(f"No GTFS stops within {a.radius_km} km of {geo['lat']},{geo['lon']} -- widen --radius-km or check --db region.")
    # A dial-a-ride's zone is not a stop (on_demand.py), so it neither centres the sheet nor
    # says which block the town is filed under. Where there is nothing else it is all there is.
    zones=on_demand.area_stops(cur)
    real=[s for s in stops if s[0] not in zones] or stops
    prefixes,prefix_counts=dominant_prefixes(real)
    anchor=chosen_anchor(cur,real,a.anchor,(geo["lat"],geo["lon"]),a.radius_km)
    # SERVICES FROM EVERY STOP WITHIN REACH, not from the dominant ATCO blocks. The
    # blocks are an authority's filing system: Saffron Walden's 51 stops within 1 km
    # carry 29 nine-character prefixes, and with services read off the one block
    # that cleared 12% it lost the 301, the 7 and seven more; Darfield lost the X19,
    # its most frequent route, and five more T4 places a route calling 20 to 190 m
    # from the centre (buses-data plan, T4, 30 Nov 2026). The prefixes are still
    # derived and carried, for road labels and derive_intown.js, but they no longer
    # decide which routes are this town's: the circle does, and drop_undrawable's
    # rim rule then asks each route to call within three quarters of it.
    near=(geo["lat"],geo["lon"],a.radius_km)
    facts=gtfs_query.query(a.db, near=near, town=a.town)
    services,dropped=drop_undrawable(cur, facts["services"], stops, a.expiring_days, a.radius_km,
                                     centre=(geo["lat"],geo["lon"]), serve_km=a.serve_km)
    for route,why in dropped:
        print(f"  DROPPED {route}: {why}")

    # palette + textOn (one colour per route, in service order)
    order=[s["route"] for s in services]
    palette={r:TOL_BRIGHT[i%len(TOL_BRIGHT)] for i,r in enumerate(order)}
    textOn={r:("#111" if palette[r] in LIGHT else "#fff") for r in order}
    # operators
    opmap={}
    for s in services: opmap.setdefault(s["operator"],[]).append(s["route"])
    operators=[{"name":k,"routes":v} for k,v in opmap.items()]
    # draft external spokes (radial seed): farthest stop + real bearing from anchor
    ext=[]
    by_routeids={}
    # map short_name -> its route_ids (re-query; gtfs_query collapsed them)
    for sn,rid in cur.execute("SELECT route_short_name, route_id FROM routes"):
        by_routeids.setdefault(sn,[]).append(rid)
    town_ids=[s[0] for s in stops]
    aclat=anchor["lat"] if anchor else geo["lat"]; aclon=anchor["lon"] if anchor else geo["lon"]
    for s in services:
        rids=by_routeids.get(s["route"],[])
        far=route_far_stop(cur,rids,town_ids,aclat,aclon) if rids else None
        if far:
            ext.append({"route":s["route"],"label":far[1],"days":s["days"],
                        "bearing":round(_bearing(aclat,aclon,far[2],far[3])),
                        "side":"up","_far_km":round(far[0],1),
                        "stops":["<fill ordered intermediate places to %s>"%far[1]]})
    if a.no_osm:
        feats,osm_state=[],"skipped"
    else:
        feats,reached=overpass_features(geo["bbox"])
        osm_state="read" if reached else "refused"

    # ---- DRAFT routes.json ----
    draft={
      "town":a.town,
      "validFrom":"DRAFT - set month/year",
      "version":"DRAFT 0",
      "_bootstrap":"Auto-drafted by bootstrap_town.py. REVIEW everything marked DRAFT/<...>: confirm services vs bustimes (community/DRT buses are NOT in BODS), choose & lock the palette (watch the river-blue clash), curate external stop chains + bearings/sides, pick the 1-3 linear features, set internalDesc. Then this becomes the S3 routes.json.",
      "anchor":anchor["atco"] if anchor else "<no anchor found>",
      "anchorLabel":qualify_anchor(anchor["name"] if anchor else "<bus station>", a.town),
      "atcoPrefix":prefixes[0],
      # EVERY block the services above were drafted from, for scaffold_town.py's S1
      # pull and draft_town.py's chains. With only `atcoPrefix` carried on, a town
      # spanning two blocks drafted routes that S1 never recorded and S2 never chained
      # -- Yatton's X1 and X1a, printed "Yatton - <dest>" (buses-data Phase 1 trial,
      # 2026-11-28). Underscored: scaffolding, not a key of the shipped config.
      "_atcoPrefixes":prefixes,
      # The circle the services were read from, [lat, lon, km]: scaffold_town.py's S1
      # pull and draft_town.py's chains read the SAME stops, so a route drafted here
      # is never one S1 did not record or S2 did not chain (T4, 30 Nov 2026).
      "_near":list(near),
      "titleColor":palette.get(order[0],"#4477AA") if order else "#4477AA",
      # A15: the estate's own answer, not the drafter's first guess. Measured across
      # the ten shipped configs on 2026-09-22: four towns carry comp 0.3 with core
      # 0.8-0.85 (Huntingdon, St Neots, Wisbech, The Shelfords) and the three still
      # on 0.55/0.22 are the ones nobody ever tuned -- including Chatteris, which
      # this drafter itself wrote. A default three towns have to overwrite is not a
      # default. See OA-436.
      "internalZoom":{"corePct":0.8,"comp":0.3},
      "palette":palette,
      "textOn":textOn,
      "routeOrder":order,
      "panelOrder":order,
      "orientationRoute":order[0] if order else "",
      "internalDesc":{r:[f"{a.town} - <dest>","<days, via ...>"] for r in order},
      "poi":{"industrialKeep":"none","excludeName":[],"tidy":list(POI_TIDY),"canon":[]},
      "operators":operators,
      # A2: "auto" sites the label on the feature's own ink (gen_internal.js's
      # AUTOPOS pass) instead of pinning it in page mm. The staggered left-margin
      # draft this replaces put every label at x=40, y=200 downwards -- and the
      # footer plate's top is about 188 mm, so the first one landed UNDER the plate
      # and the rest sat in the panel. Five town histories carry a run whose whole
      # purpose was moving a drafted feature label back onto the map. A hand-set
      # constant cannot survive a moving projection; the placer can. See OA-436.
      #
      # The label colour says WHAT the feature is, so it follows the type (2026-12-02).
      # Every feature used to be drafted with the canal's blue italic, which made a
      # railway's name and a road's number read as water. Blue is for water; a
      # railway's name is dark grey; a road carries no colour at all, because
      # gen_internal.js names a road with a black-on-white road-sign box.
      "features":[dict({"key":f["key"],"type":f["type"],"label":f["label"],
                        "labelPos":"auto"},
                       **({} if f["type"]=="road" else
                          {"labelColor":FEATURE_LABEL_COLOUR.get(f["type"],"#555555")}))
                  for f in pick_features(feats)],
      "external":ext,
      # A5 -- WHAT WAS DROPPED, carried forward so draft_town.py can put it in the
      # S1 record's `notOnLeaflet[]`, which is where this estate says "we know about
      # this route and deliberately do not draw it" and the only spelling anything
      # new may write. A route that is merely ABSENT from the config is
      # indistinguishable from one the feed never carried, and the monthly refresh
      # then re-proposes it every month. Underscored because it is scaffolding for
      # the S1 record and not a key of the shipped config. OA-436.
      "_droppedServices":[{**next((s for s in facts["services"] if s["route"]==r), {"route":r}),
                           "reason":why, **({"onDemand":True} if why==BOOKED else {}),
                           **({"expiring":True} if why.startswith(EXPIRING) else {})} for r,why in dropped]
    }
    rp=os.path.join(a.out,"routes.draft.json")
    json.dump(draft,open(rp,"w",encoding="utf-8"),indent=2,ensure_ascii=False)

    # ---- town_prefixes entry (suggested) ----
    tp_entry={a.town:{"prefixes":prefixes}}

    # ---- report ----
    R=[]
    R.append(f"# Bootstrap draft - {a.town}\n")
    R.append(f"- Geocode: {geo['display']}  ->  centre {geo['lat']:.5f}, {geo['lon']:.5f}")
    R.append(f"- In-town GTFS stops within {a.radius_km} km: {len(stops)}")
    R.append(f"- ATCO prefix(es): {', '.join(prefixes)}   (top: "+
             ", ".join(f"{p}×{n}" for p,n in prefix_counts)+")")
    if anchor:
        R.append(f"- Anchor (interchange): {anchor['atco']} = {anchor['name']}  ({anchor['routes']} routes" + (f", over {anchor['stands']} stands of one name" if anchor.get('stands',1)>1 else "") + ")")
    R.append(f"\n## Services from BODS GTFS ({len(services)})  -- confirm vs bustimes; community/DRT buses are NOT here")
    for s in services:
        v=f" (variant of {s['possibleVariantOf']})" if s.get("possibleVariantOf") else ""
        R.append(f"- **{s['route']}** {palette.get(s['route'],'')}  {s['operator']}  · {s['days']}  · "
                 f"-> {', '.join(s['headsigns'][:2]) or ', '.join(s['termini'][:2])}{v}"
                 f"  {'[has GTFS shape]' if s['hasGtfsShape'] else ''}")
    # A5: say what was NOT drafted and why, in the report a human reads. A service
    # dropped silently is indistinguishable from one the feed never carried, and the
    # reviewer has no way to disagree with a decision nothing wrote down. OA-436.
    if dropped:
        R.append(f"\n## Services the feed carries and this draft DROPPED ({len(dropped)})")
        R.append("Every rule here reads GTFS and none is a judgement about whether the route "
                 "is worth drawing -- that decision belongs in the town's `notOnLeaflet[]`. "
                 "If one of these is wrong, the flag to override it is in the reason.")
        for route,why in dropped:
            R.append(f"- **{route}** -- {why}")
    # The boundary question: which other councils are within reach, and what to read
    # for each before S1 is done. Beside the services, because it is about them.
    naptan_db=a.naptan or os.path.join(os.path.dirname(os.path.abspath(a.db)),"naptan.sqlite")
    b_state,b_rows=boundary_areas(naptan_db,geo["lat"],geo["lon"],a.radius_km,gtfs_cur=cur)
    R.extend(boundary_section(b_state,b_rows,a.radius_km,naptan_db=naptan_db))
    R.append(f"\n## Draft external spokes (radial seed -- refine stop chains, side, bearing)")
    for e in ext:
        R.append(f"- {e['route']} -> {e['label']}  bearing≈{e['bearing']}°  ({e['_far_km']} km out)")
    R.append(f"\n## Candidate linear features (OSM) -- pick 1-3 and lock")
    for f in feats[:8]: R.append(f"- {f['type']}: {f['label']}  (key `{f['key']}`, {f['n']} ways{', %s km in the box' % f['km'] if f.get('km') else ''})")
    if not feats: R.append(osm_note(osm_state))
    R.append(f"\n## town_prefixes.json entry to add\n```json\n{json.dumps(tp_entry,indent=1,ensure_ascii=False)}\n```")
    R.append(f"\n## Next\n1. Review services vs bustimes (catch community/DRT).  2. Lock palette (river clash!).  "
             f"3. Curate external stops/bearings/sides.  4. Pick features.  5. Fill internalDesc.  "
             f"6. Move `routes.draft.json` -> S3 `routes.json` and run S2->S5.")
    rep=os.path.join(a.out,"bootstrap-report.md")
    open(rep,"w",encoding="utf-8").write("\n".join(R)+"\n")

    con.close()
    print("\n".join(R))
    print(f"\nWrote {rp}\nWrote {rep}")

if __name__=="__main__":
    main()
