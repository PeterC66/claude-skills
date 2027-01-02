#!/usr/bin/env python3
"""Tier-2 automation (process-efficiency-plan item 8): unattended DRAFT build for a
new town, GREEN-band only, through to a v1.0 draft for human correction.

Chains the existing deterministic pieces (scaffold_town.py / bootstrap_town.py /
gtfs_query.py / derive_intown.js / pull_roads.js / match_routes.js /
complexity_score.js / gen_internal.js / gen_external_radial.js /
gtfs_duration.py / render.js) with NO subjective human input, then STOPS and
writes a DRAFT-REVIEW.md explaining exactly what still needs a person before this
can ship as a real leaflet. This is NOT Tier-3 (item 9, deliberately not
recommended): every output is watermarked as an unreviewed draft, and a non-GREEN
town escalates rather than building anyway.

TARGET: a draft of the CURRENT standard map, not a v1-era one. Every built town
(St Ives, March, Huntingdon, Wisbech, St Neots, Beaconsfield, High Wycombe) uses
`internalRoads`, real external stop chains and `minutesToDestination`, so this
script produces all three. The v1 of this script (2026-08-04, superseded same day)
skipped internalRoads "to stay deterministic" -- wrong reasoning, since
pull_roads.js/match_routes.js are as deterministic as anything else here, and the
resulting draft lost route badges, "to X" terminus arrows, road names, the north
arrow, the version stamp and the focus compression ALL AT ONCE, because
gen_internal.js gates every one of them behind `IR`.

Where it still differs from a human-run S1/S2, and why:
  - S1: skips the bustimes cross-check / operator-PDF disagreement audit
    entirely. verified-services.json is built straight from the GTFS dataset
    and every route is flagged "unverified" -- community/DRT services that
    BODS omits are NOT found (a known, documented gap, not a bug).
  - S2: full route chains + stop coordinates come directly from the GTFS
    sqlite (trips/stop_times/stops), not from a bustimes scrape -- avoids the
    per-date truncation trap the manual flow works around with --dates, at the
    cost of only ever drawing the dataset's own picture of each route.
    POIs/features/roads come from live Overpass, or with --osm-db from a local
    index of one OSM extract (osm_index.py / osm_local.py), in the same queries.
  - PLACE NAMES: GTFS carries no locality column and this region's operators
    publish street-level headsigns ("Bus Station", "New Road"), so GTFS alone
    cannot name a terminus -- exactly the trap s3-config.md warns about. Place
    names come from NaPTAN's LocalityName for the stop, and for a stop NaPTAN does
    not know, from the nearest ONS Index of Place Names locality or built-up area
    (--ipn). A name that is not a confident settlement is labelled "<name> <check>"
    rather than shipped as a confident guess.
  - OFFLINE (--offline, buses-data plan T3a): the build reaches no host at all.
    It needs --osm-db, and any request that still tries the network raises
    rather than falling back (overpass_fetch.forbid_network).
  - Complexity gate: AMBER also stops here (not just RED) -- item 8 is
    explicitly scoped to GREEN-band towns; a town needing the remedy ladder
    is real per-town judgement, out of scope for an unattended draft.
  - THE CENTRE (--ons, buses-data plan stage B, 1 Dec 2026): given the place's
    ONS built-up-area centroid instead of a chosen --centre, the draft checks it
    against the town's name in NaPTAN first (centre_check.py) and draws round what
    that gives -- the point kept, moved to the name's own locality, or moved to
    where a large town's buses meet -- or REFUSES, exit 1 with nothing written,
    when the name points to a place in another district or more than 5 km away.
    --centre is a person's choice and is never checked.

Usage:
  python draft_town.py "<Town>" [--region Cambridgeshire] [--centre lat,lon | --ons lat,lon]
      [--district "<District>"] [--radius-km 1.6] [--buses-root "C:\\Buses\\buses-data"]
      [--db PATH] [--max-edge-km 2.5]
"""
import argparse, copy, json, math, os, re, shutil, sqlite3, statistics, subprocess, sys, tempfile, time
import centre_check
import colour_register
import cli   # OA-224 Tier 3.1: --buses-root, then BUSES_DIR, then the laptop
from datetime import date, datetime, timedelta
import gtfs_regions
import index_guard
import on_demand
import overpass_fetch
import same_number
import services_census

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_INTERMEDIATE = 4     # places drawn along a spoke before the terminus

# THE PUBLIC SHEET (engine 1.0.1, buses-data plan "Every English town, unattended", C6).
# ENGINE_RELEASE is the release printed on every unattended sheet's footer and the name
# of the claude-skills tag that draws it (engine-1.0, engine-1.0.1, ...): bump it in the
# same pull request as any change after a release, and tag the merge. PUBLIC_HOST and
# public_page() are the town page's address; the static site generator (plan C11) must
# make the same address from the same name, so change the rule here and there together.
PUBLIC_URL_LABEL = ""   # plan C16 item 11: the bare address beside the QR -- any label made the two footer notes wrap (measured)
ENGINE_RELEASE = "1.2.24"  # 1.2.24: the outside sheet no longer says "A runs as two arms" of a bus that leads two spokes, which is every bus that runs through the town (arm_note.js; East Winch), and a "How to use this map" panel with no room is left off instead of refusing the sheet. 1.2.23: buses to one destination share a spoke only while they have a place on the way in common, and the shared places are compared before they are thinned (_by_road, _one_spoke; St Ives' 9 and B to Huntingdon, St Neots' 18 and 905 to Cambridge). 1.2.22: the internal sheet's frame slides, at the same scale, to show the whole of a route that never leaves the town (frame_slide.js, fitAround.slide; St Ives' 300), and a drawn stop NaPTAN calls a park and ride has its name beside its dot (named_stops.js, namedStops). 1.2.21: a stop on the way that NaPTAN does not know adds no place to a spoke or to "via"; the end stop is still named by the nearest ONS place (_arm_spoke; St Neots' 18A was sent through Green End and Lower Cambourne). 1.2.20: a road OpenStreetMap closes to buses is a last resort (pull_roads.js noBus; St Ives' 9 crossed the old bridge); a route that leaves the road box and comes back is drawn out and in by its own roads, not by the shortest road between (match_routes.js GAP_KM; the same 9 down Low Road); of two patterns run equally often where one carries the other further, the further is drawn (gtfs_full_chains; the 9 to Huntingdon, not Hemingford Abbots). 1.2.19: a stop's dot is drawn only on a line that passes within 75 m of the stop, by the first route that does, and not at all where none does (design.stopDotMaxM; Loftus had one 2.4 km out). 1.2.18: the black square is drawn only where a route starts and finishes at it or it is a bus station, and the Key says so; elsewhere the stop is an ordinary dot (anchor_mark.js, design.anchorMark). 1.2.17: a route drawn as a straight line where no road was found refuses the sheet (silent_faults.js straight-line; Downside's 216 and UK910 crossed it for 30 km); a bus that starts and ends at one place elsewhere and comes back another way is titled "Circular from <place>" (circular_from; Talke's 3, 4, 38, 39), and one that ends a little way past the town names that end (describe_route; Talke's 36 from Kidsgrove); where company headings do not fit the Services list, each row names its company (panel_groups.js; Sutton in Ashfield, Billinge, Helsby). 1.2.16: a town where one route number is two operators' different buses is refused (same_number.py; Wisbech's two 46s were drawn as one, codebase review 7, R2 N53); a place is not left off as closed because of what the building used to be, and an OpenStreetMap end date is read against the day printed on the sheet (landmark_rule.js, R1 N47, N48); rung 0 is recorded as applied only when it left a route off (R2 N56). 1.2.15: a weekday a timetable declares, that no date in a feed shorter than a week could test, is kept (gtfs_query.py never_tested; High Wycombe's Carousel buses had no Thursday), and a route filed only as dates for less than a week is printed "until <date>" in place of that week's days (daysUntil; buses-data plan item 8, SC-09). 1.2.14: parallel lanes keep their order where nothing forces a swap: a stop's short back-and-forth no longer turns a corridor round (lane_normals.js minLen; Clyst St Mary), a family lane takes its normal from a member on the street (laneRefRoute; Morley), and a ribbon's members keep the corridor's side, not its leader's (ribbonSide; Perranarworthal, Preesall); exit badge rows read in the order of the lanes beneath them (exit_rows.js orderRowsByInk; Forton); silent_faults.js refuses a route whose stops near the centre are reached by road only the long way round or not at all (cut-off; Flushing, Owston Ferry) and an end caption at the end its journeys do not leave by (end-caption; Holywell Row); a public sheet says it is independent of councils, operators and the Department for Transport (L-08) and names openstreetmap.org/copyright (L-05); esc() escapes the double quote (S-12). 1.2.13: a new route's colour is the free one whose smallest CIEDE2000 difference from the routes beside it, across normal vision and simulated deuteranopia, protanopia and tritanopia, is largest (colour_register.py, site-readiness review A-04), and badges on the orange, red and teal print #111 text, not white (A-06). 1.2.12: a live route the bus data lists only until a date inside 28 days, dropped by S1's expiry rule, is left off and named in the "Also serving" note with that date, and the town draws instead of being refused, unless it makes at least half the trips of the busiest route within 1 km of the centre (services_census.py, buses-data plan item 15); one line per operator and date; and silent_faults.js no longer reads that note's lines as numbered-index rows when it sits under the index. 1.2.11: a Services subtitle too long for its column even at the 2.4 mm floor takes more lines instead of running off the sheet (services_panel.js subLines; Ramsey's 301), and a merged variant's days are said once per group, the lead's own first. 1.2.10: different routes that share a road inside the frame are found (shared_families.js, measuring with corun.js, the code gen_internal.js measures with) and drawn as one ribbon of touching lines in their own colours (internalCorridors style parallel), never a tram with a bus; the gate counts a ribbon by the lanes its width takes; a ribbon member is drawn only where its own line runs, keeps its dash, and keeps its own end; the outside sheet wraps a spoke's badges into rows when the column would run through the hub, and silent_faults.js badge-off-arm refuses a badge off its spoke. 1.2.9: the complexity gate counts the crowding the internal sheet shows, over the frame the generator draws (sheet_frame.js), not the whole length of every route; the external sheet is drawn with and without design.spokeSpread and the better kept (spread_choice.js), counting what lies under the panels. 1.2.8: a town is centred where its buses meet when OpenStreetMap puts the town there too (centre_check.py, rule 8), and the sheet is rooted on the stop that was chosen, not on a neighbour's busier one (Caversham on Reading station); no other sheet moves. 1.2.7: a route is drawn from the journeys that call in the town, not from another town's route of its number (Fulbeck's 1); a route whose journeys all end in town has its spoke, or its panel row says "into town only"; one that never leaves is a Town Service (St Neots' 61); variants of one number are one line to the complexity gate (Ramsey's 301); a long title shrinks to fit (Great Shelford and Stapleford); a one-way loop is drawn by its way out (Ramsey's X31); company headings where the list has room, a dashed spoke for a bus on fewer than five days, a time from a single trip, the town's own bus captioned on the external list, and the grey edge round the lines drawn. 1.2.6: the "Also serving" note goes under the Key, whose rows close up for it, and a build that would print it over the map is refused (Wisbech). 1.2.5: no sheet moves but a town's whose centre does; a name spelt without its apostrophe or hyphens is found (King's Lynn), and a person can choose a town's centre (--centres). 1.2.4: no sheet moves; the S1 record says where each bus goes, so a town that is not drawn can too. 1.2.3: a canal is drawn solid, not dashed (Soham Lode read as a blue railway). 1.2.2: a road name on its own stretch, a line to the town's terminus, the anchor's Key row and "A – Town – B" for a through route (Chatteris). 1.2.1: a feature name gives way to an exit caption (Hartshill), and #444's note under the Key and main roads to the streets. 1.2: framing on the hub and river, rivers before roads, the station first, the
                           # shared-road panel and a QR to the town page (plan C16). 1.1: the hand maps' house style (plan C15): chequer railway, a colour
                           # register, "to X" at the edge, buses the feed lacks, frequency tiers, vias
PUBLIC_HOST = "busmaps.uk"


def public_page(name):
    """'Wootton (Bedford)' -> 'busmaps.uk/wootton-bedford'; "Bishop's Castle" -> 'busmaps.uk/bishops-castle'.
    Takes the catalogue's full name, bracketed district included, because that is what tells
    two places of one name apart."""
    import unicodedata
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s.replace("&", " and ").replace("'", "")).strip("-")
    return f"{PUBLIC_HOST}/{s}"


def run(cmd, cwd=None, check=True):
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8")
    if check and p.returncode != 0:
        sys.stderr.write(p.stdout + "\n" + p.stderr + "\n")
        raise SystemExit(f"command failed ({p.returncode}): {' '.join(str(c) for c in cmd)}")
    return p.stdout.strip()


def node(*args, cwd=None, check=True):
    exe = shutil.which("node") or "node"
    argv = [os.path.join(HERE, a) if i == 0 else a for i, a in enumerate(args)]
    return run([exe, *argv], cwd=cwd, check=check)


def node_rc(*args, cwd=None):
    """Run a node script from this folder and return its exit code, echoing a failure's
    output -- for the one step whose refusal the drafter reads rather than dies on."""
    exe = shutil.which("node") or "node"
    p = subprocess.run([exe, os.path.join(HERE, args[0]), *args[1:]], cwd=cwd,
                       capture_output=True, text=True, encoding="utf-8")
    if p.returncode:
        sys.stderr.write(p.stdout + "\n" + p.stderr + "\n")
    return p.returncode


def t6_checks(s4, s1, naptan):
    """The checks for the faults a person found only by eye (buses-data plan T6), run on
    the S4 build before it is committed. Writes silent-faults.json and sanity.json into
    S4 and returns (refused, lines): refused when a silent-fault check FAILS or is BLIND,
    because a check that could not look has not passed (references/conventions.md), and
    when S6's structural checks (verify_report.js --sanity-only, no red team) find a HARD
    or do not finish.

    The sanity checks were recorded and not obeyed until they read the frame: on the
    trial's 22 sheets of 30 November their drawn-stop count and direction check read
    routes_intown_atco.json as the drawn window, which on a drafted town is the anchor's
    whole ATCO block, and blocked Chudleigh Knighton (judged usable), Ferndown and
    Perranarworthal. On a town with coreRadiusKm they now read the window the frame
    draws, and on the same 22 the one HARD left is Wendens Ambo's 59, which has nothing
    to draw (buses-data plan T6)."""
    exe = shutil.which("node") or "node"
    sf_args = [exe, os.path.join(HERE, "silent_faults.js"), s4, "--out", os.path.join(s4, "silent-faults.json")]
    if naptan and os.path.exists(naptan):
        sf_args += ["--naptan", naptan]
    sf = subprocess.run(sf_args, capture_output=True, text=True, encoding="utf-8")
    env = dict(os.environ, VERIFY_DIR=s4, VERIFY_SERVICES=os.path.join(s1, "verified-services.json"))
    if naptan and os.path.exists(naptan):
        env["VERIFY_NAPTAN"] = naptan
    sv = subprocess.run([exe, os.path.join(HERE, "verify_report.js"), "--sanity-only"], cwd=s4, env=env,
                        capture_output=True, text=True, encoding="utf-8")
    if sf.returncode not in (0, 1, 2):
        raise SystemExit(f"silent_faults.js crashed ({sf.returncode}):\n{sf.stderr}")
    lines = [l for l in sf.stdout.splitlines() if l.strip()]
    sanity = next((l for l in sv.stdout.splitlines() if l.startswith("SANITY ONLY")), None)
    lines.append(sanity or f"verify_report.js --sanity-only did not finish ({sv.returncode}): "
                 + (sv.stderr.strip().splitlines() or ["no output"])[-1])
    # Each HARD by name, so DRAFT-REVIEW.md says what refused the build and not only that
    # something did. Exit 1 is a HARD; any other non-zero is a run that did not finish,
    # which refuses too, as a blind check does.
    sj = os.path.join(s4, "sanity.json")
    if sv.returncode == 1 and os.path.exists(sj):
        for f in json.load(open(sj, encoding="utf-8")).get("findings", []):
            if f.get("severity") == "hard":
                lines.append(f"sanity HARD {f.get('category')}{' ' + f['route'] if f.get('route') else ''}: {f.get('message')}")
    for l in lines:
        print("  T6: " + l)
    return sf.returncode != 0 or sv.returncode != 0, lines


FEATURE_LABEL_REFUSAL = re.compile(
    r'^\[internal\] feature: label "(.+)" is set to labelPos:"auto", but no spot')


def feature_label_refusals(warnings_path):
    """build-warnings.txt -> (feature labels refused for want of room, other BLOCKING lines).

    Read from the BLOCKING section only; a label that merely moved is not in it."""
    try:
        text = open(warnings_path, encoding="utf-8").read()
    except OSError:
        return [], []
    m = re.search(r"^--- BLOCKING \(\d+\) ---\n(.*?)(?=^--- |\Z)", text, re.M | re.S)
    labels, other = [], []
    for line in (m.group(1).splitlines() if m else []):
        if not line.strip():
            continue
        hit = FEATURE_LABEL_REFUSAL.match(line)
        (labels if hit else other).append(hit.group(1) if hit else line)
    return labels, other


def retract_feature_labels(draft, labels):
    """Draw these features with no label: `labelPos: null` is the engine's own "no
    label here" (the `_none` placeholder below uses it). The line, its key and its
    name in the config are kept, so a reviewer can place the label by hand."""
    want = set(labels)
    for f in draft.get("features", []):
        if f.get("label") in want and f.get("labelPos") == "auto":
            f["labelPos"] = None
    return draft


def km_between(la1, lo1, la2, lo2):
    dla = math.radians(la2 - la1); dlo = math.radians(lo2 - lo1)
    a = math.sin(dla / 2) ** 2 + math.cos(math.radians(la1)) * math.cos(math.radians(la2)) * math.sin(dlo / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


# --------------------------------------------------------------- place naming
class PlaceNamer:
    """Name a stop's SETTLEMENT -- from NaPTAN where it can, the nearest ONS place otherwise.

    NaPTAN carries `LocalityName` per stop and it is authoritative, offline, free
    and deterministic, so it is consulted FIRST and answers almost everything
    (253/253 stops on Ramsey's chains). The nearest ONS place point is only the
    fallback for a stop NaPTAN does not know (it was a Nominatim reverse-geocode
    until buses-data plan T3a; see IPN_KINDS below).

    It used to be the other way round, and a member of the public found what that
    cost (2026-08-28, first genuine public report): Ramsey's published external
    sheet showed Whittlesey on the X31, which does not go there. Nominatim at
    zoom=14 returns `town=Whittlesey` for Pondersbridge, Turves, Coates and
    Eastrea alike -- they are all in Whittlesey's civil parish -- so FIVE distinct
    settlements answered to one name. Raising the zoom does not fix it (`town`
    still outranks `village`), and preferring the most specific instead turns
    Peterborough's Queensgate into "New Fletton". NaPTAN simply knows.

    GTFS has no locality column (schema: stop_id/stop_code/stop_name/lat/lon) and
    stop_name is a street or POI ("Bus Station", "Station Road", "Grandford
    Drove"), which is useless and often actively misleading as a terminus label --
    three different Ramsey routes all terminate at a stop called "Bus Station",
    meaning Huntingdon, St Ives and Peterborough respectively.
    """
    # A NaPTAN locality that is its parent's centre: "Leek Town Centre" (parent Leek),
    # "Sheffield Centre". The trial's sheets named those as destinations where every
    # hand-built map says "Leek" -- a bus goes TO Leek, and the stop it ends at is a
    # detail of Leek.
    CENTRE = re.compile(r"^(.*?\S)\s+(Town Centre|City Centre|Centre)$")

    # THE FALLBACK IS THE NEAREST ONS PLACE (buses-data plan T3a, 30 Nov 2026). It was a
    # Nominatim reverse-geocode, and a build that asks Nominatim depends on it: in the
    # Phase 1 trial it failed silently for the first place of three batches started at
    # once and then refused outright with HTTP 629, and each failure printed an ATCO
    # code where a place name belongs. The ONS Index of Place Names (Open Government
    # Licence) is a file on disk with a point for every named locality (LOC) and
    # built-up area (BUA) in Great Britain, so the fallback is now the nearest of those,
    # confident within CONFIDENT_KM and printed with "<check>" beyond it. Parishes,
    # wards and districts (PAR, WD, LAD...) are not settlements and are never read,
    # which is the same guard ADMIN and DISTRICT_CITY kept against Nominatim's answers.
    IPN_KINDS = ("LOC", "BUA")
    CONFIDENT_KM = 2.0
    _CELL = 0.1                                   # grid cell, degrees

    # A JOINT PARISH is an administrative union of villages that keep their own names
    # ("Holywell-cum-Needingworth"), so a half of one is not climbed into it. The same
    # test boarding_index.py makes, and for the same reason: the compound advertises a
    # village the bus may not reach.
    JOINT = re.compile(r"\s*(?:-cum-|\scum\s|-with-|\swith\s|-and-|\sand\s|\s&\s)\s*",
                       re.IGNORECASE)

    def __init__(self, naptan_db=None, ipn_csv=None):
        self.cache = {}
        self.naptan = {}
        self.area = {}                            # ATCO -> AdministrativeAreaCode
        self.parent_of = {}                       # (area, locality) -> parent locality
        self.ipn_csv = ipn_csv
        self._ipn = None                          # loaded on the first stop NaPTAN does not know
        self._ipn_names = {}                      # name -> [(lat, lon, LOC|BUA, county)]
        if naptan_db and os.path.exists(naptan_db):
            con = sqlite3.connect(naptan_db)
            ambiguous = set()
            for atco, loc, par, area in con.execute(
                    "SELECT ATCOCode, LocalityName, ParentLocalityName, "
                    "COALESCE(AdministrativeAreaCode, '') FROM naptan "
                    "WHERE LocalityName IS NOT NULL AND LocalityName <> ''"):
                loc, par = self.tidy(loc), (self.tidy(par) if par and par.strip() else None)
                self.naptan[atco] = (loc, par)
                self.area[atco] = area.strip()
                if par:
                    key = (area.strip(), loc)
                    if key in self.parent_of and self.parent_of[key] != par:
                        ambiguous.add(key)
                    self.parent_of[key] = par
            for key in ambiguous:                 # two different parents: trust neither
                self.parent_of.pop(key, None)
            con.close()
        if self.naptan:
            print(f"  PlaceNamer: {len(self.naptan):,} NaPTAN stop localities loaded")
        else:
            print("  PlaceNamer: NO NaPTAN DB -- falling back to reverse-geocoding for "
                  "every place name. Expect parish-level names (see the class docstring).")

    def locality(self, stop_id):
        """NaPTAN's own answer: (settlement, parent settlement or None)."""
        return self.naptan.get(stop_id, (None, None))

    def in_town(self, stop_id, town):
        """Is this stop in the town PROPER? (Not its outlying parts -- see of_town.)

        Strict on purpose. Folding the outlying parts in here re-creates the very
        bug this replaced: Ramsey Heights and Ramsey St Marys sit AFTER Bury,
        Wistow and Upwood in the X31's chain, so counting them as "in town" puts
        the last in-town stop back beyond the villages and drops them again. That
        was caught by prove_ramsey_spokes.py, not by reading the code.

        The test this replaces was `stop_id.startswith(atcoPrefix)`, and the ATCO
        block is an ADMINISTRATIVE grouping, not a settlement: 0500HRAMS covers
        Ramsey Heights, Ramsey St Marys, Ramsey Mereside and Ramsey Forty Foot as
        well as Ramsey. That is what dropped Bury, Wistow and Upwood off the 32 and
        X31 spokes -- both routes loop out through those villages and come BACK
        through the Ramsey ATCO block before leaving for good, so "everything after
        the last in-town stop" threw the villages away. By LOCALITY the loop is
        outside the town and survives. Ramsey End is the check on the other side:
        it reads like Ramsey and its NaPTAN parent is Warboys, so a name-prefix
        rule would have wrongly swallowed it.
        """
        loc, _par = self.locality(stop_id)
        if not loc:
            return None                       # unknown -- caller keeps the old test
        return loc == town

    def of_town(self, stop_id, town):
        """Is this stop one of the town's own outlying parts (NaPTAN parent)?

        Ramsey Forty Foot, Ramsey Heights, Ramsey Mereside and Ramsey St Marys all
        carry ParentLocalityName=Ramsey, so they are the town's own edges rather
        than destinations from it. Ramsey End is the counter-example that makes
        this a NaPTAN question and not a string one: it reads like Ramsey and its
        parent is Warboys.
        """
        loc, par = self.locality(stop_id)
        return bool(loc) and par == town and loc != town

    @staticmethod
    def tidy(name):
        # Nominatim returns "St. Ives"/"St. Neots"; every existing town config and
        # the leaflets themselves use the unpointed British form.
        return re.sub(r"\bSt\.\s+", "St ", name).strip()

    def _load_ipn(self):
        grid = {}
        if self.ipn_csv and os.path.exists(self.ipn_csv):
            import csv
            # cp1252, not UTF-8: the ONS file carries Welsh and Gaelic names in that
            # encoding ("A' Chrìon Làraic"), and it decodes with no replacement character.
            with open(self.ipn_csv, encoding="cp1252", newline="") as fh:
                for r in csv.DictReader(fh):
                    if r.get("descnm") not in self.IPN_KINDS:
                        continue
                    try:
                        la, lo = float(r["lat"]), float(r["long"])
                    except (KeyError, ValueError):
                        continue
                    cell = (math.floor(la / self._CELL), math.floor(lo / self._CELL))
                    nm = self.tidy(r["place23nm"])
                    cty = (r.get("cty23nm") or "").strip()
                    grid.setdefault(cell, []).append((la, lo, nm, cty))
                    self._ipn_names.setdefault(nm, []).append((la, lo, r["descnm"], cty))
        self._ipn = grid
        n = sum(len(v) for v in grid.values())
        print(f"  PlaceNamer: {n:,} ONS place points loaded for stops NaPTAN does not know"
              if n else f"  PlaceNamer: NO ONS Index of Place Names at {self.ipn_csv!r} -- a stop "
              f"NaPTAN does not know is labelled by its ATCO block, marked <check>")

    def _nearest(self, lat, lon):
        """The nearest ONS locality or built-up area: (km, name, county) or None."""
        if self._ipn is None:
            self._load_ipn()
        c0, c1 = math.floor(lat / self._CELL), math.floor(lon / self._CELL)
        best = None
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for la, lo, nm, cty in self._ipn.get((c0 + i, c1 + j), ()):
                    d = km_between(lat, lon, la, lo)
                    if best is None or d < best[0] or (d == best[0] and nm < best[1]):
                        best = (d, nm, cty)
        return best

    def _lookup(self, lat, lon):
        """The nearest ONS locality or built-up area: (name, confident) or (None, False)."""
        best = self._nearest(lat, lon)
        if best is None:
            return None, False
        return best[1], best[0] <= self.CONFIDENT_KM

    def name(self, stop_id, lat, lon):
        """-> (name, confident). name is never None; an unresolved stop keeps its
        own stop-level identity so the draft still renders, flagged not-confident."""
        loc, parent = self.locality(stop_id)
        if loc:
            m = self.CENTRE.match(loc)
            if m and (parent == m.group(1) or m.group(2) != "Centre"):
                return m.group(1), True       # "Leek Town Centre" is Leek
            return loc, True                  # NaPTAN is authoritative; no call needed
        # Per stop, not per ATCO block as the Nominatim lookup was: that cache existed to
        # keep the call count under the service's rate limit, and a file has none.
        if stop_id not in self.cache:
            self.cache[stop_id] = self._lookup(lat, lon)
        nm, ok = self.cache[stop_id]
        return (nm or stop_id[:9]), ok

    def _joint_parish(self, child, parent):
        parts = self.JOINT.split(parent or "")
        if len(parts) < 2:
            return False
        norm = lambda v: re.sub(r"[^a-z0-9]", "", (v or "").lower())
        return bool(norm(child)) and any(norm(x) == norm(child) for x in parts)

    # The metropolitan counties and London, as the ONS index spells them (cty23nm).
    METRO = frozenset({"Greater Manchester", "Merseyside", "South Yorkshire", "Tyne and Wear",
                       "West Midlands", "West Yorkshire", "Inner London", "Outer London"})
    ONS_NEAR_KM = 25.0

    def _ons(self, name, lat, lon):
        """The ONS index's records of `name` within ONS_NEAR_KM of a point."""
        if self._ipn is None:
            self._load_ipn()
        return [r for r in self._ipn_names.get(name, ())
                if km_between(lat, lon, r[0], r[1]) <= self.ONS_NEAR_KM]

    def terminus(self, stop_id, lat, lon, town=None):
        """-> (name, confident) for a stop where a route ENDS: the town its suburb
        belongs to, so a bus to Southmead is a bus to Bristol.

        THE NATIONAL REGISTER NAMES A CITY STOP BY ITS SUBURB (buses-data plan T3a,
        30 Nov 2026). The Phase 1 trial's 26-area register did not hold most city
        stops, so Nominatim named them by the town; the national one does, and its
        LocalityName is the suburb. Yatton's one Bristol box became "Southmead" and
        "Tyndalls Park", Chudleigh Knighton's Torquay box "Shiphay", Upper Saxondale's
        and Borrowash's Nottingham "Forest Fields". A passenger goes TO Bristol; where
        in Bristol the bus stops is a detail of Bristol, which is the rule CENTRE
        already applies to "Leek Town Centre". Only the end is lifted -- a tick on the
        road out may be a suburb, because there it says where the bus passes.

        The climb is boarding_index.py's, so the two sheets cannot disagree about what
        a place is called: to the TOP of the chain (Orchard Park -> Kings Hedges ->
        Cambridge), within the stop's own administrative area (a namesake's parent in
        another county is not this place's), never through a name the register gives
        two different parents, never out of a joint parish, and never to the town the
        sheet is drawn for -- a route ending in the town's own suburb keeps the suburb.

        TWO LIMITS, MEASURED ON THE THIRTY (re-run of 30 Nov 2026). The register's
        hierarchy goes above the town: Shiphay -> Torquay -> TORBAY, a borough, which
        Chudleigh Knighton printed. So the climb stops at the first ONS built-up area
        (BUA) it reaches, and a terminus that is a built-up area itself is not lifted.
        And in a METROPOLITAN COUNTY or London NaPTAN files the towns the 1974
        boroughs merged under the borough's main town: Sutton Coldfield under
        Birmingham, Bilston under Wolverhampton, Willenhall under Walsall, Rishworth
        and West Vale under Halifax. Lifting those prints a city the bus does not
        reach, which is false, where the suburb name it replaces is only unfamiliar;
        nothing in NaPTAN or the ONS index tells such a town from a suburb (stop
        counts, child localities, NaPTAN's Town column, distance and the BUA list were
        all tried), so there the end keeps its own name.
        """
        nm, ok = self.name(stop_id, lat, lon)
        loc, par = self.locality(stop_id)
        if not loc or not par or self._joint_parish(loc, par):
            return nm, ok
        # The county is read off the ONS place nearest the STOP, not off the
        # terminus's own name: Barkisland's S6 ends at a Sowerby in Calderdale that the
        # index holds no record of, and its name alone let it be lifted to Halifax.
        here = self._nearest(lat, lon)
        own = self._ons(loc, lat, lon)
        if (here and here[2] in self.METRO) or any(r[2] == "BUA" for r in own):
            return nm, ok
        area, cur, seen = self.area.get(stop_id, ""), par, {loc}
        while cur not in seen:
            seen.add(cur)
            if any(r[2] == "BUA" for r in self._ons(cur, lat, lon)):
                break                         # a town: the climb is done
            nxt = self.parent_of.get((area, cur))
            if not nxt or nxt == cur or self._joint_parish(cur, nxt):
                break
            cur = nxt
        m = self.CENTRE.match(cur)
        if m and m.group(2) != "Centre":
            cur = m.group(1)
        if town and cur == town:
            return nm, ok
        # NOR TO THE TOWN'S OWN PARENT, unless that is a town in its own right. NaPTAN
        # files every Malvern suburb, Great Malvern included, under "The Malverns", which
        # is no built-up area but an umbrella name. So Great Malvern's 42 to Malvern Link
        # and its 334 to Malvern Wells were both lifted to "The Malverns", and the sheet
        # printed two boxes with one name on opposite sides of town (the fifth sample,
        # 1 December). A route from Hartford to a Huntingdon suburb still says
        # Huntingdon, because Huntingdon is a built-up area.
        if town and cur in self.ancestors(town) and not any(
                r[2] == "BUA" for r in self._ons(cur, lat, lon)):
            return nm, ok
        return cur, True

    def ancestors(self, town):
        """Every NaPTAN parent above `town`, in any administrative area that files it."""
        if not hasattr(self, "_ancestors"):
            self._ancestors = {}
        if town not in self._ancestors:
            out = set()
            for (area, loc), par in self.parent_of.items():
                if loc != town:
                    continue
                cur, seen = par, {loc}
                while cur and cur not in seen:
                    seen.add(cur)
                    out.add(cur)
                    cur = self.parent_of.get((area, cur))
            self._ancestors[town] = out
        return self._ancestors[town]

    def label(self, stop_id, lat, lon, fallback=""):
        """A human-facing label; appends ' <check>' when the name isn't a
        confident settlement, so a reviewer sees the doubt rather than a
        confident-looking wrong name."""
        nm, ok = self.name(stop_id, lat, lon)
        if ok:
            return nm
        return f"{nm or fallback or '?'} <check>"


# ---------------------------------------------------------------- S1: services
def build_verified_services(gtfs_services_path, out_path, dropped=()):
    """The S1 record: what this town runs, and what it knows about and will not draw.

    `dropped` is bootstrap_town.py's A5 list. Those services are moved OUT of
    `services[]` and into `notOnLeaflet[]`, which is the estate's one spelling for
    "we know about this route and deliberately do not draw it" -- the other three
    are read for ever and written never (check-exclusion-fields.mjs). Recording it
    matters more than it looks: a route merely MISSING from the S1 record is
    indistinguishable from one the feed never carried, so the monthly refresh
    proposes it again every month, and the reviewer has no way to disagree with a
    decision nothing wrote down. OA-436.
    """
    facts = json.load(open(gtfs_services_path, encoding="utf-8"))
    services = facts["services"] if "services" in facts else facts
    by_route = {str(d.get("route")): d for d in (dropped or ())}
    services = [s for s in services if str(s["route"]) not in by_route]
    # gtfs_query.py's "termini" is raw BODS trip_headsign stop-name text ("Bus
    # Station", "Grays Lane"), never a settlement -- so it is stamped the same way
    # place_verified_services.js already stamps a headsign-sourced termini:
    # terminiSource: "gtfs-headsign" tells verify_report.js's terminus check
    # (place-termini-are-headsigns) not to score a non-match as a HARD fault.
    # Chatteris's first S6 was BLOCKED with six terminus HARDs for exactly this
    # reason -- unstamped, the check read raw stop names as settlement claims.
    verified = [{**s, "verified": False,
                 "verifySource": "GTFS only (Tier-2 auto-draft) -- NOT cross-checked against "
                                 "bustimes.org or the operator's own timetable; community/DRT "
                                 "services absent from BODS are NOT included",
                 **({"terminiSource": "gtfs-headsign"} if s.get("termini") else {})}
                for s in services]
    not_on = [{"route": d.get("route"), "operator": d.get("operator", ""),
               "days": d.get("days", ""), "name": d.get("longName", ""),
               "servesTown": True, "source": "gtfs",
               "reason": d.get("reason", ""),
               **({"onDemand": True} if d.get("onDemand") else {}),
               **({"expiring": True} if d.get("expiring") else {})} for d in (dropped or ())]
    out = {"services": verified}
    if not_on:
        out["notOnLeaflet"] = not_on
    json.dump(out, open(out_path, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    return [s["route"] for s in verified]


# ------------------------------------------- S2: chains + coords direct from GTFS
WAY_STOPS = 3            # stops kept past the town on each way out: enough to say which road it is


def gtfs_full_chains(db, routes, prefix, town_stops=()):
    """Per route: the modal (most-frequent) stop pattern per direction_id -- the
    route's canonical journey, not every timing variation.

    SCOPED TO THE TOWN. `route_short_name` is not unique within a BODS region, and
    this function's output becomes `routes_full_atco.json` -- the drawn geometry.
    Until 2026-08-28 it pulled every trip on every route with that number ANYWHERE
    in the region, so a town drafting its route 9 could be handed a different
    operator's route 9 from sixty miles away and draw it. Measured 2026-08-22: six
    of our eight towns carry at least one colliding number (St Ives four -- `A`, `B`
    Stagecoach East vs First Norfolk & Suffolk, `9` Dews vs A2B, `5A` Stagecoach
    East vs Stephensons). Nothing shipped is known to be wrong because Ramsey is the
    only town ever auto-drafted and it has no collision; the next one would have been.

    The restriction is the one `gtfs_duration.py` already applies and comments: keep
    only trips of that short_name which actually CALL AT a stop in this town. Trips
    dropped by it are counted and printed, so the scoping is visible rather than
    silent. See OA-097.
    """
    # EVERY BLOCK THE TOWN SPANS, not the first. bootstrap_town.py keeps each ATCO block
    # holding 12% or more of the in-radius stops and drafts services from all of them,
    # so a town whose stops sit in two blocks had routes in its config with no chain:
    # Yatton's X1 and X1a (Bristol - Weston) and Upper Saxondale's 657 were in the
    # Services panel as "Yatton - <dest>" and drawn nowhere. Phase 1 trial, 2026-11-28.
    prefixes = (prefix,) if isinstance(prefix, str) else tuple(prefix)
    # EVERY STOP WITHIN THE TOWN'S REACH, whatever its block (`town_stops`, the stop
    # ids of bootstrap's circle); given, it is the whole test and the blocks are not asked.
    # S1 lists every route calling in that circle, so a
    # chain scoped to the blocks alone would find no in-town trip for a route that
    # calls only at another block's stops -- Saffron Walden's 301, T4 (buses-data plan,
    # 30 Nov 2026) -- and draw nothing for a route the panel lists.
    con = sqlite3.connect(db); cur = con.cursor()
    zones, booked = on_demand.booked(cur)     # a booked journey follows no road, and a zone is no stop
    town_set = set(town_stops or ()) - zones
    if town_set:
        cur.execute("CREATE TEMP TABLE _town_stops(stop_id TEXT PRIMARY KEY)")
        cur.executemany("INSERT OR IGNORE INTO _town_stops VALUES (?)", [(s,) for s in town_set])
    out = {}
    dropped_total = 0
    for route in routes:
        route_ids = [r[0] for r in cur.execute(
            "SELECT route_id FROM routes WHERE route_short_name=?", (route,))]
        if not route_ids:
            out[route] = {"directions": [], "canonical": [], "all": []}
            continue
        ph = ",".join("?" * len(route_ids))
        # ONE OF THE CIRCLE'S STOPS, NOT ONE OF THE BLOCK'S (engine 1.2.7, 17 December 2026). The
        # blocks were an alternative here until then, and a block reaches other towns: Fulbeck's
        # takes in Skegness, whose own route 1 runs far more journeys than the Lincoln -
        # Grantham 1 through Fulbeck and so won the modal vote below. The sheet then said
        # Fulbeck's main bus goes to neither, and panel-no-spoke refused it. Seven of the
        # proving samples' 120 places were refused that way, every one for a bus that does
        # call there. S1 chose these routes by the same circle, so each has a trip in it.
        like, args = (("s.stop_id IN (SELECT stop_id FROM _town_stops)", []) if town_set else
                      (" OR ".join("s.stop_id LIKE ?" for _ in prefixes), [p + "%" for p in prefixes]))
        in_town = {r[0] for r in cur.execute(
            "SELECT DISTINCT t.trip_id FROM trips t JOIN stop_times st ON st.trip_id=t.trip_id "
            "JOIN stops s ON s.stop_id=st.stop_id "
            "WHERE t.route_id IN (%s) AND (%s)" % (ph, like),
            route_ids + args)} - booked
        groups = {}
        reach = set()            # every stop some journey calls at AFTER calling in the town
        ways = {}                # ...and each distinct road out those journeys take: WAY_STOPS
        for rid in route_ids:
            for tid, headsign, did in cur.execute(
                    "SELECT trip_id, trip_headsign, direction_id FROM trips WHERE route_id=?", (rid,)).fetchall():
                if tid not in in_town:
                    dropped_total += 1
                    continue
                stops = [row[0] for row in cur.execute(
                    "SELECT stop_id FROM stop_times WHERE trip_id=? "
                    "ORDER BY CAST(stop_sequence AS INT)", (tid,)) if row[0] not in zones]
                if len(stops) < 2:
                    continue
                here = next((i for i, x in enumerate(stops)
                             if (x in town_set if town_set else x.startswith(prefixes))), None)
                if here is not None:
                    reach.update(stops[here + 1:])
                    last = max(i for i, x in enumerate(stops)
                               if (x in town_set if town_set else x.startswith(prefixes)))
                    way = tuple(stops[here:last + 1 + WAY_STOPS])
                    if len(way) > 1:
                        ways[way] = ways.get(way, 0) + 1
                g = groups.setdefault((did, tuple(stops)),
                                      {"name": headsign or f"direction {did}", "stops": stops, "n": 0})
                g["n"] += 1
        best = {}
        for (did, _s), g in groups.items():
            if did not in best or g["n"] > best[did]["n"]:
                best[did] = g
        # THE LINE RUNS TO THE TOWN'S TERMINUS (buses-data 2026-12-13). The modal pattern
        # can stop short of it: four of Chatteris's five 303s from Huntingdon end at
        # Fenland Way on the edge of town, one runs on through Dock Road, Ash Grove and
        # King Edward Road to East Park Street, and every 303 back starts there. The
        # modal rule drew 150 m of purple at the edge of the sheet and nothing in town.
        # A pattern of the same direction that IS the modal one, carried further at
        # either end through this town's stops only, is the same journey to its
        # terminus rather than a detour, so the longest such pattern is drawn.
        def _in_town(sid):
            return sid.startswith(prefixes) or sid in town_set
        for did, g in list(best.items()):
            m = g["stops"]
            ext = None
            for (d2, s2), g2 in groups.items():
                if d2 != did or len(s2) <= len(m):
                    continue
                k = len(m)
                head = list(s2[:k]) == m and all(_in_town(x) for x in s2[k:])
                tail = list(s2[-k:]) == m and all(_in_town(x) for x in s2[:-k])
                if (head or tail) and (ext is None or len(s2) > len(ext["stops"])):
                    ext = g2
            if ext:
                print(f"  {route}: drawn to its town terminus on {ext['n']} trip(s)' pattern, which carries "
                      f"the modal one ({g['n']} trip(s)) {len(ext['stops']) - len(m)} stop(s) further in town")
                best[did] = dict(ext, n=g["n"])
        # AND A TIE GOES TO THE JOURNEY THAT CARRIES ON (engine 1.2.20). Every pattern of St Ives'
        # 9 is one trip, so "the modal one" was whichever the feed listed first: the 10:40, which
        # turns back at Hemingford Abbots, over the 13:40, the same stops and on to Huntingdon.
        # Where a pattern run as often IS the chosen one carried further, it is drawn.
        for did, g in list(best.items()):
            k, m = len(g["stops"]), g["stops"]
            on = [g2 for (d2, s2), g2 in groups.items() if d2 == did and len(s2) > k and g2["n"] >= g["n"]
                  and (list(s2[:k]) == m or list(s2[-k:]) == m)]
            if on:
                best[did] = max(on, key=lambda x: (len(x["stops"]), x["stops"]))
                print(f"  {route}: two patterns run equally often and one carries the other "
                      f"{len(best[did]['stops']) - k} stop(s) further, so that one is drawn")
        dirs = [{"name": g["name"], "stops": g["stops"]} for g in best.values()]
        way_ll = gtfs_coords(db, sorted({s for w in ways for s in w}))[0]
        out[route] = {"directions": dirs, "canonical": dirs,
                      "all": sorted(set(a for d in dirs for a in d["stops"])),
                      "reach": gtfs_coords(db, sorted(reach))[0],
                      # commonest first; by coordinate, since no other file has every stop
                      "ways": [[way_ll[s] for s in w if s in way_ll]
                               for w in sorted(ways, key=lambda w: (-ways[w], w))]}
        # AND SAY WHICH IN-TOWN STOPS THE MODAL RULE JUST THREW AWAY (OA-175).
        #
        # One pattern per direction_id is right for the drawn line -- a minority
        # timing variation should not put a detour on the map. But the docstring
        # above says "not every timing variation", and a pattern that calls
        # somewhere the modal one does not is not a timing variation at all: it is
        # a STOP the town's map will not show. Ramsey's 32 has two Mon-Fri
        # term-time trips into Abbey College, 08:30 in and 15:30 out, and the
        # college was already on the sheet as a landmark -- so the sheet named the
        # school and hid its bus, and a member of the public noticed.
        #
        # This does not add the stop, because adding it silently is the worse
        # error: a tick on the line says "the bus calls here", and twice a day on
        # school days is not what a reader takes from that. It NAMES it, with the
        # trip count, so somebody decides. Measured on Ramsey, the whole town
        # yields exactly one such stop on one of five routes, so this is a line or
        # two of output and not a wall of it.
        kept = set(a for d in dirs for a in d["stops"])
        missed = {}
        for tid in in_town:
            for (sid,) in cur.execute(
                    "SELECT stop_id FROM stop_times WHERE trip_id=?", (tid,)):
                if (sid.startswith(prefixes) or sid in town_set) and sid not in kept | zones:
                    missed[sid] = missed.get(sid, 0) + 1
        for sid, n in sorted(missed.items(), key=lambda kv: -kv[1]):
            nm = cur.execute("SELECT stop_name FROM stops WHERE stop_id=?", (sid,)).fetchone()
            print(f"  {route}: {nm[0] if nm else sid} ({sid}) is called at by {n} trip(s) in this "
                  f"town but is on NO modal pattern, so it will not appear on the map. "
                  f"Decide whether it should -- see OA-175.")
    con.close()
    if dropped_total:
        print(f"  chains scoped to "
              f"{f'{len(town_set)} stop(s) within reach' if town_set else '*, '.join(prefixes) + '*'}: "
              f"dropped {dropped_total} trip(s) on same-numbered "
              f"routes that never call at this town (see OA-097)")
    return out


def stops_within(db, lat, lon, km):
    """The stop ids within `km` of (lat, lon): bootstrap's circle, read again."""
    con = sqlite3.connect(db)
    try:
        out = []
        for sid, la, lo in con.execute(
                "SELECT stop_id, stop_lat, stop_lon FROM stops WHERE stop_lat<>'' AND stop_lon<>''"):
            try:
                if km_between(lat, lon, float(la), float(lo)) <= km:
                    out.append(sid)
            except (TypeError, ValueError):
                pass
        return out
    finally:
        con.close()


def checked_centre(town, ons, district, naptan, ipn, db, centres=None, page_name=None, osm=None):
    """--ons: the ONS centroid checked against the town's name (centre_check.py).

    Returns ("lat,lon", answer) for the build to draw round, or prints the refusal
    and exits 1 BEFORE the scaffold, so a refused place gets no folder -- the
    trial's drivers recorded such a place without one, and a folder holding only
    a refusal would read to status.js as a town. The answer is printed as one
    `CENTRE {json}` line, which is what a driver records. The bracketed suffix of a
    sample's name ("Tye Green (Colchester)") is not part of the name NaPTAN knows.

    --centres: a town listed there by its full name (--page-name) is drawn round the point a
    person chose, whatever the check says. A file named and not there stops the build: the town
    would otherwise be drawn, or refused, on the answer the file exists to correct."""
    la, lo = [float(x) for x in ons.split(",")]
    if not (naptan and os.path.isfile(naptan)):
        raise SystemExit(f"--ons: the NaPTAN register {naptan!r} is not a file, and the centre "
                         f"check reads the town's name there")
    if not (ipn and os.path.isfile(ipn)):
        print(f"  centre check: no ONS index at {ipn!r}, so a same-name locality is not "
              f"tested for its district")
        ipn = None
    if centres and not os.path.isfile(centres):
        raise SystemExit(f"--centres: {centres!r} is not a file")
    hand = centre_check.read_hand(centres) if centres else {}
    r = centre_check.resolve_town(naptan, page_name or town, la, lo, district, ipn, db, hand, osm)
    print("CENTRE " + json.dumps(r, ensure_ascii=False))
    if r["source"] == "refused":
        print(f"REFUSED (centre check) -- {r['why']}. Nothing was drafted.")
        sys.exit(1)
    return f"{r['centre'][0]},{r['centre'][1]}", r


# A ROAD BOX TOO BIG TO DRAW FROM (buses-data plan, the fourth sample, 30 November).
# Thetford's coaches reach London and Cambridge at their next stop, so the box the
# roads were pulled for was 175 km square, the answer was 721 MB, and the build crashed
# in Node after 614 s. Over the 105 builds of the fourth and fifth samples Thetford's
# box was 30,753 km2 and the next largest 1,772 km2 (Billingborough), with no answer
# over 24 MB, so the line sits well clear of every build that drew.
MAX_ROADS_BOX_KM2 = 5000


def roads_box_km2(query):
    """(area in km2, "N x M km") of the bbox in a pull_roads.js Overpass query."""
    m = re.search(r"\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\);out", query)
    if not m:
        raise SystemExit("pull_roads.js --print-query printed a query with no box: " + query[:200])
    s_, w, n, e = (float(x) for x in m.groups())
    h = (n - s_) * 111.2
    wd = (e - w) * 111.2 * math.cos(math.radians((n + s_) / 2))
    return h * wd, f"{h:.0f} x {wd:.0f} km"


def refuse_at_s1(town_dir, town, what, lines, stage="S1"):
    """Stop a draft after S1, with DRAFT-REVIEW.md saying why, and exit 1 -- the code a
    refused build has always exited with (the S4 gate, the T6 checks)."""
    review = os.path.join(town_dir, "DRAFT-REVIEW.md")
    with open(review, "w", encoding="utf-8") as fh:
        fh.write(f"# DRAFT REVIEW -- {town}\n\n> **REFUSED at {stage} ({what}).** Nothing was "
                 f"drawn.\n\n" + "\n".join(f"- {ln}" for ln in lines) + "\n")
    print(f"REFUSED ({what}) -- see {review}")
    sys.exit(1)


def two_buses(db, routes, prefixes, town_stops, namer):
    """What refuses a town where one route number is two operators' different buses, a line per number."""
    con = sqlite3.connect(db)
    try:
        stops = set(town_stops or ()) or {r[0] for p in prefixes for r in con.execute(
            "SELECT stop_id FROM stops WHERE stop_id LIKE ?", (p + "%",))}
        found = same_number.find(con.cursor(), routes, stops)
    finally:
        con.close()
    ll, nm = gtfs_coords(db, sorted({b["to"] for f in found for b in f["buses"]}))
    return same_number.lines(found, lambda s: (namer.name(s, *ll[s])[0] if s in ll else "") or nm.get(s, s))


def rung_0(s2):
    """Apply the ladder's rung 0. ("" or why it failed, the routes it newly left off): the record says
    what happened, not that it was asked for (engine 1.2.16; 378 builds said "auto-applied" and none was)."""
    def skipped():
        with open(os.path.join(s2, "match_cfg.json"), encoding="utf-8") as fh:
            return json.load(fh).get("skipRoutes") or []
    before = skipped()
    p = subprocess.run([shutil.which("node") or "node", os.path.join(HERE, "curate_services.js"), "--apply"],
                       cwd=s2, capture_output=True, text=True, encoding="utf-8")
    if p.returncode:
        return ((p.stderr or p.stdout).strip().splitlines() or [f"exit {p.returncode}"])[-1][:200], []
    return "", [r for r in skipped() if r not in before]


def gtfs_coords(db, atcos):
    con = sqlite3.connect(db); cur = con.cursor()
    ll, nm = {}, {}
    for a in atcos:
        row = cur.execute("SELECT stop_name, stop_lat, stop_lon FROM stops WHERE stop_id=?", (a,)).fetchone()
        if row and row[1] not in ("", None) and row[2] not in ("", None):
            nm[a] = row[0]
            ll[a] = [float(row[1]), float(row[2])]
    con.close()
    return ll, nm


# ------------------------------------------------- external spokes + termini
def spoke_for_route(chain, ll, prefix, anchor_ll, namer, town=None):
    """Derive one external spoke from a route's canonical chain.

    Picks the direction whose far end is farthest from the anchor, then walks
    OUTWARD from the last in-town stop collecting distinct settlement names --
    giving the ordered intermediate places ... terminus list gen_external_radial.js
    draws, and that gtfs_duration.py --fill matches its destination on (it uses
    the LAST name in "stops").

    "In town" is a NaPTAN LOCALITY test, not an ATCO-prefix one -- see
    PlaceNamer.in_town for why, and for the public report that found the
    difference. Also returns `otherEnd`: a route running THROUGH the town reaches
    a second destination this spoke cannot express, and dropping it silently lost
    Chatteris off Ramsey's 303. It is reported, not drawn -- a second spoke is a
    bearing/collision decision a human should make.
    """
    def _in_town(a):
        v = namer.in_town(a, town) if town else None
        return a.startswith(prefix) if v is None else v

    best = None
    for d in chain.get("canonical") or chain.get("directions") or []:
        stops = [a for a in d["stops"] if a in ll]
        if len(stops) < 2:
            continue
        span = _pass_span(stops, ll, anchor_ll, _in_town)
        if span is None:
            continue                          # this pattern never comes near the town
        end = stops[-1]
        dist = km_between(anchor_ll[0], anchor_ll[1], ll[end][0], ll[end][1])
        if best is None or dist > best[0]:
            best = (dist, stops, span)
    if not best or best[0] < 1.0:            # never leaves town -> no spoke
        return None
    dist, stops, (first_in, last_in) = best
    primary = _arm_spoke(stops[last_in:], ll, anchor_ll, namer, town)
    if not primary:
        return None
    places = primary["stops"]
    # A through service reaches a second place the chosen direction never names.
    other = None
    for d in chain.get("canonical") or chain.get("directions") or []:
        ds = [x for x in d["stops"] if x in ll]
        if len(ds) < 2:
            continue
        for x in (ds[0], ds[-1]):
            if _in_town(x):
                continue
            nm, _ok = namer.terminus(x, ll[x][0], ll[x][1], town=town)
            if nm and nm not in places and km_between(
                    anchor_ll[0], anchor_ll[1], ll[x][0], ll[x][1]) >= 1.0:
                other = nm
    primary.update({"far_km": round(dist, 1), "otherEnd": other,
                    "endChoice": _end_candidates(chain, ll, anchor_ll, namer, primary["label"])})
    primary["arms"] = _other_arms(chain, ll, anchor_ll, namer, town, _in_town, primary)
    return primary


def _pass_span(stops, ll, anchor_ll, in_town):
    """(first, last) index of where a chain passes the town.

    The town's own stops where the chain has any. Where it has NONE -- the route skirts
    the town, or the town's NaPTAN block is not its locality -- the one stop nearest the
    anchor, so that the chain is still split where it passes. Until the Phase 1 trial
    (buses-data, 2026-11-28) a chain with no in-town stop was treated as all outward,
    and the spoke then listed both ends as one journey: East Rainton's 454 drawn with
    Fatfield "on the way to" Easington Lane, which lie on opposite sides of the town,
    and Bedlington's 57A to North Shields drawn via Ashington, which is the other way.
    """
    idx = [i for i, a in enumerate(stops) if in_town(a)]
    if idx:
        return idx[0], idx[-1]
    near = min(range(len(stops)), key=lambda i: km_between(
        anchor_ll[0], anchor_ll[1], ll[stops[i]][0], ll[stops[i]][1]))
    # NOR A PATTERN THAT NEVER COMES NEAR. A town's ATCO block can reach a town miles
    # away: Chard's also holds Frome, 60 km off, whose own route 30 then chained as
    # Chard's, and the re-run drew Chard's 30 "to Frome ~7 min". A pattern whose
    # nearest stop is more than PASS_KM out does not pass this town; None says so.
    if km_between(anchor_ll[0], anchor_ll[1], ll[stops[near]][0], ll[stops[near]][1]) > PASS_KM:
        return None
    return near, near


def _thin(mids):
    """At most MAX_INTERMEDIATE of the places on the way, an even sample in travel order."""
    if len(mids) <= MAX_INTERMEDIATE:
        return list(mids)
    step = len(mids) / MAX_INTERMEDIATE
    return [mids[int(i * step)] for i in range(MAX_INTERMEDIATE)]


def _arm_spoke(arm, ll, anchor_ll, namer, town):
    """One spoke from one arm: `arm[0]` is where the bus leaves the town, the rest is
    its road out, in travel order. None when the arm names nowhere 1 km or more out.

    Returns label, ordered stops, bearing, and `fromStop` / `toStop` -- the two stops
    the journey time is measured between (see arm_minutes)."""
    if len(arm) < 2:
        return None
    origin, outward = arm[0], arm[1:]
    end = outward[-1]
    if km_between(anchor_ll[0], anchor_ll[1], ll[end][0], ll[end][1]) < 1.0:
        return None
    places, parents, sure, seen, stop_of = [], {}, {}, set(), {}
    for a in outward:
        if town and namer.of_town(a, town):
            continue                          # the town's own outskirts, not a destination
        # A stop on the way that the register does not know adds no place: the nearest ONS
        # place is a guess, and via_on_chain.js refuses a place no stop is in (St Neots' 18A).
        if a != end and namer.naptan and not namer.locality(a)[0]:
            continue
        nm, ok = namer.name(a, ll[a][0], ll[a][1])
        if nm and nm not in seen and nm != town:
            seen.add(nm); places.append(nm); sure[nm] = ok
            parents[nm] = namer.locality(a)[1]
            stop_of[nm] = a
    if not places:
        return None
    # The terminus is where the chain ENDS, not the last new name on it. A route
    # that runs Hartford -> Huntingdon -> Newtown -> Huntingdon meets Huntingdon
    # early, so dedup-by-first-sighting left the spoke labelled "Newtown" -- a
    # suburb standing in for the town, which is the same class of error as
    # "Whittlesey" standing in for Pondersbridge.
    term, _ok = namer.name(end, ll[end][0], ll[end][1])
    if term in places:
        places = [p for p in places if p != term] + [term]
        stop_of[term] = end
    # A terminus nobody could name is not the destination to print. Until the Phase 1
    # trial the re-ordering above dropped its doubt flag, so a district answer
    # ("West Suffolk", "City of Nottingham") went out as a confident destination. The
    # last confident place on the road is where the reader is told it goes; only if
    # there is none does the spoke keep the flagged name, for review to replace.
    while len(places) > 1 and not sure[places[-1]]:
        places.pop()
    # The end is named by its TOP parent (PlaceNamer.terminus, buses-data plan T3a):
    # Yatton's X10 goes to Bristol, not to Southmead. If the town is already a tick on
    # the road -- the bus crosses Bristol's centre and ends in a suburb beyond it --
    # that tick moves to the end rather than printing twice.
    own = places[-1]
    if sure[places[-1]]:
        a = stop_of[places[-1]]
        top, _ok = namer.terminus(a, ll[a][0], ll[a][1], town=town)
        if top != places[-1]:
            places = [p for p in places[:-1] if p != top] + [top]
            sure[top] = True
            parents.setdefault(top, None)
    # Fold the terminus's own suburbs into it. NaPTAN's ParentLocalityName makes
    # Stanground and Fletton parts of Peterborough, Hartford and Sapley parts of
    # Huntingdon, Westry part of March -- and a spoke naming three suburbs before
    # the town reads as four separate destinations.
    if len(places) > 1:
        places = [p for p in places[:-1] if parents.get(p) != places[-1]] + [places[-1]]
    called = [p for p in places if sure[p]]      # every named place, for record_destinations()
    # Thin the intermediates. A GTFS chain passes through every hamlet on the road
    # (Ramsey->St Ives listed ten), which overflows the spoke and collides with the
    # neighbouring one; s3-config.md's crowded-radial recipe explicitly includes
    # "thin the intermediate stops". Keep the terminus plus an even sample.
    places = _thin(places[:-1]) + [places[-1]]
    places = [p if sure[p] else f"{p} <check>" for p in places]
    bearing = _bearing(anchor_ll[0], anchor_ll[1], ll[end][0], ll[end][1])
    return {"label": places[-1], "stops": places, "bearing": round(bearing),
            "fromStop": origin, "toStop": end, "called": called,
            # The end's own name before the lift, for one_box_per_destination
            "endOwn": own if sure[own] else None}


SAME_ROAD_DEG = 30       # two ends of one route this close in bearing are one road
PASS_KM = 3.0            # a pattern whose nearest stop is farther out does not pass the town


def _bearing_gap(a, b):
    d = abs(a - b) % 360
    return min(d, 360 - d)


def _other_arms(chain, ll, anchor_ll, namer, town, in_town, primary):
    """Every OTHER end of a through route, each as a spoke of its own.

    A spoke is one road out of town, so a route that runs through has two, and until
    the Phase 1 trial (buses-data, 2026-11-28) the second was only reported, never
    drawn: Sandbach's external omitted Crewe and Alsager, Barkisland's Huddersfield and
    West Vale, Chard's Axminster, Babraham's Cambridge, all with the internal sheet's
    arrows pointing to them. A passenger reads a missing
    end as "you cannot get there from here".

    Each direction's OUTBOUND arm is a real journey away from the town, so those come
    first. The part BEFORE the town, read backwards, is used only where no direction
    leaves that way -- a feed carrying one direction of a route. An arm is dropped when
    it names the same place as a spoke already kept, or ends at a place that spoke
    calls at (a short working along the same road).
    """
    kept = [primary] if primary else []      # None: route_destinations(), no spoke of its own
    cands = []
    for d in chain.get("canonical") or chain.get("directions") or []:
        stops = [a for a in d["stops"] if a in ll]
        if len(stops) < 2:
            continue
        span = _pass_span(stops, ll, anchor_ll, in_town)
        if span is None:
            continue
        first_in, last_in = span
        cands.append((0, stops[last_in:]))
        cands.append((1, stops[:first_in + 1][::-1]))
    out = []
    for _rank, arm in sorted(cands, key=lambda c: c[0]):
        sp = _arm_spoke(arm, ll, anchor_ll, namer, town)
        if not sp:
            continue
        if any(sp["label"] == k["label"] or sp["label"] in k["stops"]
               or k["label"] in sp["stops"] for k in kept):
            continue
        # Within SAME_ROAD_DEG of a spoke already kept, it is the same road out under
        # another name, not the other end: the re-run of the Phase 1 trial drew Wendens
        # Ambo's 319 to Haverhill AND to Withersfield beside it (18 degrees apart), and
        # Perranarworthal's 36S to Truro and to Penair, a part of Truro (20 degrees).
        if any(_bearing_gap(sp["bearing"], k["bearing"]) < SAME_ROAD_DEG for k in kept):
            continue
        sp["far_km"] = round(km_between(anchor_ll[0], anchor_ll[1],
                                        ll[sp["toStop"]][0], ll[sp["toStop"]][1]), 1)
        kept.append(sp); out.append(sp)
    return out


def _leaves_for(stop, reach, namer, ll, town=None):
    """Does any journey run from the town to the place `stop` is in? `reach` is {stop: [lat, lon]}.

    The place, not the stop: the journey out may end across the road, in the next locality, or in
    another suburb of the city the sheet names (a bus in from Trumpington and out to
    Addenbrooke's is a bus to Cambridge both ways)."""
    if stop in reach:
        return True
    loc = namer.locality(stop)[0]
    if loc and any(namer.locality(a)[0] == loc for a in reach):
        return True
    if stop not in ll:
        return False
    place, sure = namer.terminus(stop, *ll[stop], town=town)
    return sure and any(namer.terminus(a, *at, town=town) == (place, True) for a, at in reach.items())


def route_arms(chain, ll, prefixes, anchor_ll, namer, town):
    """Every road out of town a route has -> (arms you can take a bus FROM the town along,
    arms it only comes IN by), primary first, in spoke_for_route()'s shape.

    spoke_for_route() measures a direction by its last stop, so it finds nothing for a route
    whose usual journeys all END in town, and until engine 1.2.7 the sheets then asked no
    further: nine of the proving samples' places were refused for a panel row with no spoke.
    _other_arms() reads such a route backwards, and route_destinations() already did.

    BUT READ BACKWARDS IS NOT RUN BACKWARDS. Counted on the 27 November 2026 feed, seven of
    the nine were refused for a route with no journey out at all: both journeys of Worthington's
    961 come IN from Winstanley Park. A spoke on "Buses from Worthington" would send somebody to wait
    for a bus that never comes, so such an arm is handed back separately and the panel says
    which way it runs. `chain["reach"]` (gtfs_full_chains) holds the stops some journey calls
    at after the town; a chain without it is taken at its word, as before."""
    sp = spoke_for_route(chain, ll, prefixes, anchor_ll, namer, town)
    if sp:
        arms = [sp, *sp["arms"]]
    else:
        def in_town(a):
            v = namer.in_town(a, town) if town else None
            return a.startswith(prefixes) if v is None else v
        arms = _other_arms(chain, ll, anchor_ll, namer, town, in_town, None)
    if "reach" not in chain:
        return arms, []
    out = [a for a in arms if _leaves_for(a["toStop"], chain["reach"], namer, ll, town)]
    return out, [a for a in arms if not any(a is o for o in out)]


def own_stop(a, prefixes, namer, town):
    """The stop is the town's own or one of its outlying parts'."""
    v = namer.in_town(a, town)
    return a.startswith(prefixes) if v is None else (v or namer.of_town(a, town))


def stays_in_town(chain, ll, prefixes, namer, town):
    """Every stop the route calls at is the town's own or one of its outlying parts."""
    stops = [a for d in chain.get("directions") or [] for a in d["stops"] if a in ll]
    return bool(stops) and all(own_stop(a, prefixes, namer, town) for a in stops)


CIRCLE_ENDS_KM = 0.4      # a journey that ends this near where it began has come round
CIRCLE_SAME_ROAD_KM = 0.25     # a stop on the way back this near one on the way out is the same road
CIRCLE_SAME_SHARE = 0.3       # more of the way back than this on the same road is there and back


def circular_from(chain, ll, namer, town, in_town):
    """The place outside the town a circular route starts and ends at -> its name or None.

    Talke's 3, 4, 38 and 39 leave Hanley bus station, come round through Talke by one road and go
    home by another, and "Talke and Talke Pits – Stoke-on-Trent" read as a bus that starts in Talke
    (Peter, 22 December 2026). Every direction must close; and a route that retraces its road is
    there and back, not a circle. Of 140 routes that close, in the newest build of 755 places, 64
    have under 0.3 of their way back beside their way out, and nearly all the rest 0.4 or more."""
    name = None
    for d in chain.get("canonical") or chain.get("directions") or []:
        stops = [a for a in d["stops"] if a in ll]
        if len(stops) < 5 or in_town(stops[0]) or km_between(*ll[stops[0]], *ll[stops[-1]]) > CIRCLE_ENDS_KM:
            return None
        turn = max(range(len(stops)), key=lambda i: km_between(*ll[stops[0]], *ll[stops[i]]))
        way_out, back = stops[:turn + 1], stops[turn + 1:-1]
        same = sum(any(km_between(*ll[a], *ll[b]) < CIRCLE_SAME_ROAD_KM for b in way_out) for a in back)
        if same > CIRCLE_SAME_SHARE * len(back):
            return None
        name, sure = namer.terminus(stops[0], *ll[stops[0]], town=town)
        if not sure or name == town:
            return None
    return name


def title_facts(chain, arms, ll, prefixes, anchor_ll, namer, town):
    """What describe_route() needs when a route's spoke does not say it -> its title's words, or None.

    A circular route from somewhere else is "Circular from <there>", spoke or no spoke. The rest
    have no spoke, and are three kinds. One that never leaves the town and its outlying parts is its Town Service: St
    Neots' 61 ends in Eynesbury, and "St Neots - Eynesbury" was refused as a destination no
    spoke draws. One that only comes in is titled the way it runs, "Boxworth - St Ives". One
    that goes out and comes back within a journey is named by its farthest place."""
    def in_town(a):
        v = namer.in_town(a, town)
        return a.startswith(prefixes) if v is None else v

    out, inward = arms
    if out:
        start = circular_from(chain, ll, namer, town, in_town)
        return f"{CIRCULAR_FROM}{start}" if start else None
    if stays_in_town(chain, ll, prefixes, namer, town):
        return f"{town} Town Service"
    for a in inward:
        if "<check>" not in a["label"]:
            return f"{a['label']} – {town}"

    loops = _loop_arms(chain, ll, anchor_ll, namer, town, in_town)
    return f"Circular via {loops[0]['far']}" if loops else None


CIRCULAR_FROM = "Circular from "
INWARD_NOTE = "into town only"     # the panel's words for a route that only comes in


def _loop_arms(chain, ll, anchor_ll, namer, town, in_town):
    """The stretches on which a journey leaves the town and comes back to it, each as a spoke with
    `far`, its farthest named place; farthest first. Read by route_destinations() only: a loop
    has no one direction to draw."""
    out = []
    for d in chain.get("canonical") or chain.get("directions") or []:
        stops = [a for a in d["stops"] if a in ll]
        inside = [i for i, a in enumerate(stops) if in_town(a)]
        for i, j in zip(inside, inside[1:]):
            mid = [a for a in stops[i + 1:j] if not namer.of_town(a, town)]
            if not mid:
                continue
            km, far = max((km_between(anchor_ll[0], anchor_ll[1], ll[a][0], ll[a][1]), a) for a in mid)
            name, sure = namer.name(far, ll[far][0], ll[far][1])
            sp = _arm_spoke([stops[i], *mid], ll, anchor_ll, namer, town) if km >= 1.0 and sure else None
            if sp:
                out.append((km, {**sp, "far": name}))
    return [sp for _km, sp in sorted(out, key=lambda x: -x[0])]


def _end_candidates(chain, ll, anchor_ll, namer, chosen):
    """Every place this route could defensibly have been labelled, and its distance.

    OA-436, in place of A13. The audit asked the drafter to "name the end most
    journeys reach, or the larger locality". Measured on the six spokes it was
    filed for, BOTH of those rules pick the label the drafter already writes, and
    the live map's label is the other one:

      * St Ives B, Wisbech 60 and St Neots 905 are THROUGH routes. The live sheets
        name Hinchingbrooke, Downham Market and Bedford; the farther end -- and the
        larger locality -- is Cambridge, Three Holes' far side, and Cambridge
        again. "The larger locality" writes the draft's answer, not the map's.
      * St Ives 9 is a 35-stop circular that ends back at the bus station, so it
        has no far end at all and the drafter silently took the other direction's
        3 km out-and-back to Hemingford Abbots. Its farthest stop is a village on
        the loop, not the Huntingdon the sheet names -- Huntingdon is one of the
        twelve localities the loop passes through and nothing in the feed ranks it
        above the other eleven.
      * Route 9 carries 6 trips at the town and 69 carries 4, and EVERY stop
        pattern on both is a single trip -- so "the end most journeys reach" has
        nothing to count.

    Which end of a through route to draw is a decision about the whole sheet (St
    Ives already draws Cambridge on route A, so B's Cambridge end would duplicate
    it), and which of a circular's twelve localities is "the" destination is not in
    the feed. So this stops the drafter presenting a guess as a fact and hands the
    reviewer the alternatives it chose between -- the house move everywhere else
    here, as in gtfs_full_chains()'s report of the stops the modal rule threw away.
    """
    seen, out = {chosen}, []
    for d in chain.get("canonical") or chain.get("directions") or []:
        stops = [a for a in d["stops"] if a in ll]
        if len(stops) < 2:
            continue
        far = max(stops, key=lambda a: km_between(anchor_ll[0], anchor_ll[1], ll[a][0], ll[a][1]))
        for a in (stops[-1], far):
            km = km_between(anchor_ll[0], anchor_ll[1], ll[a][0], ll[a][1])
            if km < 1.0:
                continue
            nm, _ok = namer.terminus(a, ll[a][0], ll[a][1])
            if nm and nm not in seen:
                seen.add(nm); out.append({"place": nm, "km": round(km, 1),
                                          "onPattern": len(stops)})
    return out


MIN_CORUN = 0.6          # the engine's own corridors_report.json threshold


def _sibling_pairs(routes):
    """Route numbers that LOOK like variants of one service -> [(base, member)].

    Two shapes, and the second is the one GTFS's own declaration cannot reach:
      * a route that EXTENDS another present route by one or two characters --
        301S of 301, AW1X of AW1. gtfs_query.py already calls this
        `possibleVariantOf`, and this reproduces it so the caller has one list.
      * a set of routes that share a stem of two or more characters once a one- or
        two-character tail is stripped, where the stem is NOT itself a route --
        Chatteris' ZIP2 and ZIP3, and 301S/301V/301X in a town whose feed carries
        no plain 301. `possibleVariantOf` requires the base to be PRESENT, so in
        those towns it declares nothing and all three drafted as separate routes.

    This only PROPOSES. Whether a pair is one line is decided by the co-run and
    destination tests in variant_families(), because the shape of a route number is
    not evidence about the road. _variant_tail() is what keeps the proposals narrow
    enough for those tests to be meaningful rather than a sieve.
    """
    rs = sorted(routes)
    pairs, claimed = [], set()
    for r in rs:
        for b in rs:
            if r != b and r.startswith(b) and _variant_tail(b, r[len(b):]):
                pairs.append((b, r)); claimed.add(r); break
    stems = {}
    for r in rs:
        if r in claimed:
            continue
        for cut in (1, 2):
            stem, tail = r[:-cut], r[-cut:]
            if len(stem) >= 2 and stem not in routes and _variant_tail(stem, tail):
                stems.setdefault(stem, []).append(r); break
    for stem, members in stems.items():
        if len(members) < 2:
            continue
        lead, rest = members[0], members[1:]
        pairs += [(lead, m) for m in rest]
    return pairs


def _variant_tail(stem, tail):
    """Is `tail` a VARIANT MARKER on `stem`, rather than the next route number?

    It is when it changes character class: a letter after a number (301 -> 301S,
    AW1 -> AW1X) or a number after a letter (ZIP -> ZIP2). Both are how an operator
    writes "this is a pattern of that service", and both are what the estate's real
    families look like.

    It is NOT when the tail continues the class, because then the two names are
    simply adjacent numbers in a range and nothing about them says one is the
    other's variant. This is the whole guard: without it "303" and "305" share the
    stem "30", "9" and "904" share the stem "9", and "400" and "401" share "40" --
    and Ramsey's 303 and 305 BOTH go to Huntingdon, so the destination test would
    not have caught them either. decollide_bearings() says why that merge would be
    wrong: they are genuinely distinct services, and spreading their spokes apart
    is the remedy, not claiming they are one line.
    """
    if not tail or not stem or not tail.isalnum():
        return False
    return stem[-1].isdigit() != tail[0].isdigit()


CELL_DEG = 0.001         # complexity_score.js's own cell, about 111 m


def path_cells(routes_paths):
    """{route: set(cell)} over the MATCHED paths -- complexity_score.js's measure.

    Deliberately the same arithmetic as that file's detectFamilies(), on the same
    `routes_paths.json`, so the drafter proposes only what the engine's own
    corridors_report.json would go on to confirm. Reproduced rather than imported
    because complexity_score.js is a CLI that wants a built S4, and the merge has
    to be decided in S3 -- which is the whole reason the after-the-fact report was
    never able to stop a bad bundle, only describe one. Checked against St Ives'
    report on 2026-09-22: 0.328 and 0.337 out of this, 0.328 and 0.337 out of it.
    """
    pts = {k: v.get("pts") or [] for k, v in (routes_paths.get("routes") or {}).items()}
    las = [p[0] for v in pts.values() for p in v]
    if not las:
        return {}
    lon_scale = math.cos(((min(las) + max(las)) / 2) * math.pi / 180) or 1.0
    cell_lo = CELL_DEG / lon_scale
    return {k: {(math.floor(p[0] / CELL_DEG), math.floor(p[1] / cell_lo)) for p in v}
            for k, v in pts.items()}


def _co_run(cells, member, lead):
    """MUTUAL overlap, as complexity_score.js insists and for its reason: a
    one-directional test bundles a short shuttle into the long trunk route it
    merely shares a mile with. Returns (shared_of_member, shared_of_lead)."""
    a, b = cells.get(member) or set(), cells.get(lead) or set()
    if not a or not b:
        return None
    inter = len(a & b)
    return inter / len(a), inter / len(b)


def weak_family_rows(cr, styled=()):
    """corridors_report.json -> the lines the review should print, or [].

    `styled` names the leads of styled families (engine release 4's shared-road
    ribbons). Their members share only part of their routes by design and keep their
    own colours where they part, so "under 60% shared" is the size of the shared
    stretch, not a bundle drawing one line where the map has two; they are skipped.

    THIS IS A CHECK THAT LIED, and the shape is why it is now a function with its
    own tests rather than four lines inside main(). It read `corridors[].overlap`
    and `corridors[].fraction`; the file has carried `families[].members[]
    .sharedFraction` and `families[].weakMembers[]` throughout. Neither key it
    looked for has ever existed, so it found nothing, and DRAFT-REVIEW.md printed
    "The engine's overlap report raised no warnings" beside a report flagging every
    member of St Ives' 301 family. A sentence asserting a finding about a file it
    never read is worse than no sentence: the reviewer stops looking.

    `sharedMin` comes from the report rather than from a constant here, because the
    engine owns that threshold and a second copy of it drifts.
    """
    floor = cr.get("sharedMin", MIN_CORUN)
    rows = []
    for fam in (cr.get("families") or cr.get("corridors") or []):
        lead = fam.get("lead", "?")
        if lead in styled:
            continue
        seen = set()
        for mem in (fam.get("members") or []):
            frac = mem.get("sharedFraction", mem.get("overlap", mem.get("fraction")))
            if isinstance(frac, (int, float)) and frac < floor:
                route = mem.get("route", "?")
                seen.add(route)
                rows.append(f"{lead}/{route} shares {frac:.2f} of its drawn line "
                            f"(weakest against {mem.get('weakestAgainst', '?')})")
        for route in (fam.get("weakMembers") or []):
            if route not in seen:
                rows.append(f"{lead}/{route} flagged weak by the engine")
    return rows


def _dest_name(spoke):
    return (spoke or {}).get("label") or "(nowhere out of town)"


def _same_road(member_spoke, lead_spoke):
    """Do two spokes describe one service's road out of town?

    Yes when they name the same destination, and ALSO when one terminates at a
    place the other calls AT: 301 runs St Ives - Pidley - Warboys - Ramsey and
    301X stops at Warboys, so 301X is a short working of 301 and not a separate
    line. Requiring the labels to match outright refused that merge and left 301X
    in the palette with its own colour for a stretch of road already drawn.

    A shared destination is NOT on its own enough to merge -- Ramsey's 303 and 305
    both end at Huntingdon by different roads -- which is why this is only ever the
    second of two tests, behind the in-town co-run one.

    ONE SPOKE AND NO SPOKE IS A REFUSAL, both ways round, and Huntingdon's AW1 and
    AW1X are the measured case: every stop the map draws for AW1X is AW1's, but
    AW1X runs on to Alconbury Weald and AW1 stays in town. Fold them and the town
    loses the only line that reaches Alconbury Weald -- which reads to a passenger
    as "you cannot get there from here", the exact fault DRAFT-REVIEW.md item 15
    exists to stop. The other way round is no better: a member that never leaves
    town, badged onto the lead's spoke, claims a journey it does not run.
    """
    if not member_spoke or not lead_spoke:
        return member_spoke == lead_spoke        # both absent = both stay in town
    a, b = member_spoke.get("label"), lead_spoke.get("label")
    return a == b or a in (lead_spoke.get("stops") or []) or b in (member_spoke.get("stops") or [])


def variant_families(services, paths=None, dest=None):
    """Group a route with the variants that really are one line -> {lead:[members]}.

    Returns (families, rejected), rejected being [(lead, member, why)] so the draft
    review can print what was proposed and turned down.

    WHAT CHANGED IN OA-436, and why it cuts both ways. This used to read ONLY
    gtfs_query.py's `possibleVariantOf` and accept every declaration unexamined.
    That was wrong in both directions, and both were measured on 2026-09-22:

      TOO NARROW. `possibleVariantOf` needs the BASE ROUTE to be in the feed at
      this town. Chatteris carries ZIP2 and ZIP3 and no ZIP, so the feed declared
      nothing and a human put them on one spoke by hand. _sibling_pairs() now
      proposes those too.

      TOO WIDE, and this is the expensive half. The feed declares 301S a pattern of
      301 at St Ives, and on the drawn lines 301S shares 7% of its path with 301
      while 301 shares 36% of its with 301S: 301S runs right round the town by
      Burleigh Centre, Burrel Road, Cambridge Drive and Chestnut Road, and 301 does
      not go near any of them. Accepting that declaration and taking 301S out of
      the palette would have deleted a line of real ink and left the sheet claiming
      301 covers ground it never sees.

    SO THE TEST IS THE ENGINE'S OWN, RUN EARLY. corridors_report.json already
    measures exactly this -- mutual 111m-cell overlap of the matched paths -- but it
    is written in S4, after the bundle has been configured and drawn, so it could
    only ever describe a bad bundle and never prevent one. path_cells() computes
    the same number in S3 off the same S2 file, so the draft proposes only what the
    report would confirm.

    A SECOND MEASURE WAS TRIED FIRST AND WAS WRONG, which is why this says which.
    Counting shared IN-TOWN STOPS instead accepted St Ives' 301V and 301X (their
    three drawn stops are 301's) and Chatteris' ZIP3 (all nine are ZIP2's). The
    matched paths refuse all three, and on Chatteris the refusal is checkable: the
    live sheet draws ZIP2 and ZIP3 as two lines sharing one spoke, which is what
    0.534 mutual overlap should produce. A stop list is not the ink.

    Then the destinations, because geometry alone still bundles Huntingdon's 303
    and 305 (identical in town) and 301 with 302 at St Ives (mutual overlap 1.000,
    one going to Ramsey and the other to March).

    THE NUMBER IS NOT STABLE BETWEEN RUNS, and a draft is the right place for that
    to be true. The matched path comes from pull_roads.js's LIVE Overpass query, so
    two drafts of the same town on the same feed can disagree: St Ives' 301S
    against 301 measured 0.069/0.358 on one run and 0.18/0.54 on the next, the
    route set being identical both times. Far from the threshold that changes
    nothing -- every member of that family was refused both times -- but a pair
    sitting near 0.6 could merge on one draft and not the next, so the answer is
    reported and never assumed: every merge AND every refusal is printed with its
    own number, to stdout and into DRAFT-REVIEW.md, for somebody to agree with.

    `paths` is routes_paths.json, S2's matched geometry. `dest` is {route: spoke}
    taken BEFORE the merge, each spoke carrying its `label` and ordered `stops`.
    Called with neither, every proposal is accepted and the behaviour is the old
    one, which is what keeps the unit tests honest about the difference.
    """
    known = {s["route"] for s in services}
    cells = path_cells(paths) if paths else None
    fam, rejected = {}, []
    for lead, member in _sibling_pairs(known):
        if cells:
            share = _co_run(cells, member, lead)
            if share is None:
                rejected.append((lead, member,
                    f"{member} or {lead} has no matched path in this town, so there is nothing "
                    f"to compare -- left as its own route rather than bundled on trust"))
                continue
            if min(share) < MIN_CORUN:
                rejected.append((lead, member,
                    f"the drawn lines share {share[0]:.0%} of {member} and {share[1]:.0%} of "
                    f"{lead} (the engine's own corridor threshold is {MIN_CORUN:.0%} BOTH ways) "
                    f"-- bundling them would draw one line where the map has two"))
                continue
        if dest is not None and not _same_road(dest.get(member), dest.get(lead)):
            dm, dl = dest.get(member), dest.get(lead)
            if bool(dm) != bool(dl):
                out, stays = (member, lead) if dm else (lead, member)
                why = (f"{out} leaves town for {_dest_name(dm or dl)} and {stays} does not, so "
                       f"folding them would put {stays} on a spoke it never runs, or drop "
                       f"{out}'s destination off the map altogether")
            else:
                why = (f"{member} goes to {_dest_name(dm)} and {lead} to {_dest_name(dl)}, and "
                       f"neither terminus is a place the other calls at -- same stem, "
                       f"different service")
            rejected.append((lead, member, why))
            continue
        fam.setdefault(lead, []).append(member)
    return {lead: sorted(m) for lead, m in fam.items()}, rejected


def family_spoke(arms):
    """The spoke variant_families() compares a route by: its first road out, or, for a route
    that only comes in, that road marked so that it matches only another that comes in from
    the same place, never one that runs there."""
    out, inward = arms
    if out or not inward:
        return out[0] if out else None
    label = f"(in from {inward[0]['label']})"
    return {"label": label, "stops": [label]}


def merge_variant_families(draft, externals, families):
    """Fold each family's members onto its lead -> (externals kept, members merged away).

    `draft` is changed in place; `families` is variant_families()'s {lead: [members]}.

    A12 -- A MERGED MEMBER IS TAKEN OUT OF EVERY ROUTE-KEYED MAP, which until OA-436
    the merge did not do. It removed 301S/301V/301X from external[] and recorded the
    family in internalCorridors, but bootstrap_town.py had already given each of them
    its own palette colour, its own routeOrder and panelOrder slot, its own
    internalDesc line and its own row under the operator -- so the draft still shipped
    twelve routes where the live St Ives map has nine, and the Services panel listed
    three variants that no line on either sheet draws. A route merged onto another's
    line is not a route this map has; it is a member of one. The internalCorridors
    entry main() writes is where it still exists.

    AND OFF THE LEAD'S SPOKE, which OA-436 missed. The lead's spoke was still given
    `routes: [lead, *members]`, so gen_external_radial.js stacked a badge for every
    member on it -- in grey, because the member no longer had a palette colour -- and
    the badge named a route that no Services panel lists. Five of the Phase 1 re-run's
    nineteen pairs carried one (Greatham's 36A, Perranarworthal's 32A, Rudloe's 10A,
    Yatton's X1a, Babraham's 13A; buses-data, 2026-11-28). Ramsey's published sheet is
    the precedent: its 301S/301V/301X are in internalCorridors and on no spoke, no
    palette and no panel, and its 301 spoke carries the 301 alone. A spoke's routes[]
    is for SEPARATE services sharing one destination (High Wycombe, Whittlesey's 32 and
    X32), every one of them in the palette and the panel; a bundled member is not one.
    """
    merged_away = {m for members in families.values() for m in members}
    kept = [e for e in externals if e["route"] not in merged_away]
    for e in kept:
        if isinstance(e.get("routes"), list):
            e["routes"] = [r for r in e["routes"] if r not in merged_away]
            if e["routes"] in ([], [e["route"]]):
                del e["routes"]
    if not merged_away:
        return kept, merged_away
    for key in ("palette", "textOn", "internalDesc"):
        if isinstance(draft.get(key), dict):
            draft[key] = {r: v for r, v in draft[key].items() if r not in merged_away}
    for key in ("routeOrder", "panelOrder"):
        if isinstance(draft.get(key), list):
            draft[key] = [r for r in draft[key] if r not in merged_away]
    draft["operators"] = [o for o in ({**o, "routes": [r for r in o.get("routes", [])
                                                       if r not in merged_away]}
                                      for o in draft.get("operators", []))
                          if o["routes"]]
    if draft.get("orientationRoute") in merged_away:
        draft["orientationRoute"] = (draft.get("routeOrder") or [""])[0]
    if draft.get("routeOrder"):
        draft["titleColor"] = draft["palette"].get(draft["routeOrder"][0], draft.get("titleColor"))
    return kept, merged_away


SHARED_STYLE = "parallel"   # plan item 18: Peter chose it from the prototypes, 18 December 2026


def route_modes(db_path, services):
    """{route: GTFS route_type, or None when it cannot be told}, for shared_families.js.

    S1 does not record a service's mode, and a tram and a bus must never be one ribbon
    (Cleveleys' Tram and 1 were bundled on the prototype sheets). The type is read from the
    national database by the route's number and its operator; a joint operator is written
    "Lynx / Stagecoach East" and is looked up by each name. Failing that, the number's type
    across the whole feed is used only when every route of that number agrees. A route
    whose type cannot be told pairs with nothing, which costs a ribbon and never draws a
    false one."""
    out = {}
    try:
        con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    except sqlite3.Error:
        return {str(s["route"]): None for s in services}
    q_op = ("SELECT DISTINCT COALESCE(NULLIF(r.route_type,''),'3') FROM routes r JOIN agency a USING(agency_id) "
            "WHERE r.route_short_name=? AND a.agency_name=?")
    q_any = "SELECT DISTINCT COALESCE(NULLIF(route_type,''),'3') FROM routes WHERE route_short_name=?"
    for s in services:
        r = str(s["route"])
        types = set()
        for op in [o.strip() for o in str(s.get("operator") or "").split("/") if o.strip()]:
            types |= {t for (t,) in con.execute(q_op, (r, op))}
        if not types:
            types = {t for (t,) in con.execute(q_any, (r,))}
        out[r] = types.pop() if len(types) == 1 else None
    con.close()
    return out


def find_shared_families(s2, frame_file, order, variants, modes):
    """shared_families.js over the S2 folder and the frame the gate counts -> its answer.

    A finder that cannot answer stops the build rather than drawing the town unbundled:
    the gate would then count a different sheet from the one Peter's rule draws, and a
    broken finder would pass unseen across a whole catalogue."""
    tmp = os.path.join(s2, "_shared_input.json")
    json.dump({"order": list(order), "variants": variants, "modes": modes},
              open(tmp, "w", encoding="utf-8"), ensure_ascii=False)
    p = subprocess.run([shutil.which("node") or "node", os.path.join(HERE, "shared_families.js"),
                        "--dir", s2, "--frame", frame_file, "--input", tmp, "--json"],
                       capture_output=True, text=True, encoding="utf-8")
    try:
        return json.loads(p.stdout)
    except ValueError:
        raise SystemExit("shared-road families could not be found, so the town is not drawn: "
                         + (p.stderr or p.stdout or "no output").strip()[-600:])


def corridors_with_shared(variants, shared):
    """internalCorridors: each shared-road family as one styled entry, every other variant
    family as it was -> dict.

    A family's UNITS are routes or variant families; the entry lists each unit's lead and
    then its variant members, as the prototypes did. A variant member is not in the palette
    or the draw order, so it is never painted; it is listed so the gate counts its matched
    path inside the family and not as a line of its own."""
    cfg, used = {}, set()
    for g in shared:
        routes = []
        for u in g:
            routes += [u] + [m for m in variants.get(u, []) if m != u]
        used |= set(g)
        cfg[routes[0]] = {"routes": routes[1:], "style": SHARED_STYLE}
    for lead, members in variants.items():
        if lead not in used:
            cfg[lead] = members
    return cfg


SPLIT_MAX_SPOKES = 10    # past this, spokes split by road are joined again
SAME_DEST_DEG = 60       # one destination's spokes this close in bearing share one box


def _mean_bearing(bearings):
    x = sum(math.cos(math.radians(b)) for b in bearings)
    y = sum(math.sin(math.radians(b)) for b in bearings)
    return round(math.degrees(math.atan2(y, x))) % 360


WEEK_DAYS = 5            # a spoke whose buses run on fewer days than this is dashed


def part_week(routes, families, facts):
    """Do these buses between them run on fewer than WEEK_DAYS days of the week? external[].limited,
    which dashes the spoke and puts "certain days only, check times" in its key.

    The days are S1's daysFlags, Monday first, taken together over every bus on the spoke and
    every variant folded onto one, because a reader at the stop can catch any of them. A route
    S1 gives no days for is not claimed to be part-week."""
    days = [False] * 7
    for r in routes:
        for m in [r, *families.get(r, [])]:
            flags = (facts.get(m) or {}).get("daysFlags")
            if not flags:
                return False
            days = [d or bool(f) for d, f in zip(days, flags)]
    return 0 < sum(days) < WEEK_DAYS


def local_loops(order, externals, descs, town):
    """routes.json localLoops[]: the town's own buses that no spoke can draw, captioned.

    The external list badges only a route some spoke carries (legend_key.js), so St Ives' 300 was
    missing from it with nothing to say the town has such a bus. A bus that only comes INTO town
    is left off on purpose: the sheet is of buses from the town. `descs` is internalDesc, so this
    list says what the Services panel says (Alton's 206 was a Town Service on one sheet only)."""
    on_spoke = {r for e in externals for r in [e["route"], *e.get("routes", [])]}
    out = []
    for r in order:
        title = (descs.get(r) or [""])[0] if r not in on_spoke else ""
        if title == f"{town} Town Service":
            out.append({"route": r, "label": "town service"})
        elif title.startswith("Circular via "):
            out.append({"route": r, "label": title[0].lower() + title[1:]})
    return out


def _on_the_way(e):
    """Every named place the spoke's bus calls at before its destination, in travel order and
    before any thinning. A spoke built without `_called` has only its ticks to go by."""
    return [p for p in (e.get("_called") or e["stops"]) if p != e["label"] and "<check>" not in p]


def _common(members):
    """The places on the way that EVERY member calls at, in the first member's order."""
    return [p for p in _on_the_way(members[0]) if all(p in _on_the_way(m) for m in members[1:])]


def _by_road(members):
    """One destination's spokes, grouped by the road they take -> [[spoke, ...], ...].

    Buses share a spoke only while they have a place on the way in common, so that the shared
    spoke still has something to say (claude-skills #475). St Ives' 9 by the Hemingfords and B
    by Wyton Airfield have none, and one spoke for both named nothing. A bus with no named place
    on the way joins only others like it: St Neots' 905 took Cambourne off the 18's spoke. A
    route's second arm stays with its first, one badge not two."""
    groups = []
    for m in members:
        mine = next((g for g in groups if any(x["route"] == m["route"] for x in g)), None)
        if mine is None:
            way = _on_the_way(m)
            fits = [(len(set(_common(g)) & set(way)), -i) for i, g in enumerate(groups)
                    if (set(_common(g)) & set(way)) or (not way and not any(map(_on_the_way, g)))]
            mine = groups[-max(fits)[1]] if fits else None
        if mine is None:
            groups.append([m])
        else:
            mine.append(m)
    return groups


def _rejoin_cost(a, b):
    """How many ticks the sheet loses if these two spokes become one."""
    return len(_thin(_common(a))) + len(_thin(_common(b))) - len(_thin(_common(a + b)))


def one_box_per_destination(externals, limit=SPLIT_MAX_SPOKES):
    """Every spoke that names the same destination becomes ONE -> (externals, kept_apart).

    THE FAULT. A drafted external sheet drew one spoke per route per road out, so a
    destination three buses reach was printed in three boxes: Truro in five at
    Perranarworthal, Saffron Walden in five at Wendens Ambo, Derby in four at Borrowash.
    It was the commonest fault left on the Phase 1 trial, on 13 of T3's 17 pairs with
    faults (buses-data BusMapsUK plan, T3), and a reader sees five ways to Truro where
    there is one place. The place radial (aggregate_destinations.js) already draws one
    spoke per place you can REACH with a badge for every bus that takes you there, and
    the hand-built High Wycombe sheet shares spokes the same way, through
    `external[].routes`, which gen_external_radial.js has drawn since then. So this
    changes the CONFIG the drafter writes and nothing in any generator, and no
    hand-built map can move.

    WHAT A SHARED SPOKE CLAIMS, and why each part is what it is:
      * `routes`: every service that gets there, lead first. The lead is the first in
        route order (externals arrive in that order), so the spoke keeps the colour
        the lead has on the internal sheet.
      * `stops`: only the places EVERY service on the spoke calls at, in the lead's
        order, then the destination. Compared on the full lists and thinned afterwards:
        two lists thinned first can share nothing though the buses share six places
        (Craven Arms' X81 and x81 to Newtown). A tick on a spoke with four badges says all four
        buses stop there; the union would put Chaddesden on the 9's road. The place
        radial goes further and draws no ticks on a multi-route spoke.
      * `bearing`: the circular mean of the members'. `_legs` keeps each member's
        two stops so main() times every leg and prints the FASTEST, which is what
        gtfs_duration.py --fill-place does for the place radial ("the journey a
        rider would actually choose").
    decollide_bearings() spreads Ramsey's 303 and 305 rather than merging them, on
    the grounds that merging would be an unfounded claim. That was about drawing two
    roads as one ROAD; a box is a destination, and a spoke with two badges and only
    the shared ticks says no more than that both buses go there.

    NOT WHEN THE BUSES TAKE DIFFERENT ROADS (claude-skills #475). Buses with no place on
    the way in common get a spoke each to the same destination; see _by_road(). On a sheet
    that would pass `limit` the splits that lose fewest ticks are joined again; main() lowers
    it where the sheet drawn has no room for its panels (rejoin_until_it_fits).

    NOT WHEN THE NAME LIES ON TWO SIDES OF TOWN. A destination is one place, so its
    spokes leave in roughly one direction; members join only within SAME_DEST_DEG
    of the box's first spoke (twice SAME_ROAD_DEG, the test for one route's two ends
    being one road). Beyond that the spokes stay apart and the pair is returned in
    `kept_apart` for DRAFT-REVIEW.md, because one name on opposite sides is more
    likely a naming fault than one place. A label still carrying `<check>` is never
    merged: it is not yet a name.
    """
    out, boxes, apart = [], {}, []
    for e in externals:
        label = e.get("label", "")
        if "<check>" in label:
            out.append(e)
            continue
        box = next((b for b in boxes.get(label, [])
                    if _bearing_gap(b["_bearings"][0], e["bearing"]) <= SAME_DEST_DEG), None)
        if box is None:
            if boxes.get(label):
                first = boxes[label][0]
                apart.append(f"{label}: {e['route']} leaves at {e['bearing']} degrees and "
                             f"{first['route']} at {first['_bearings'][0]}, "
                             f"{_bearing_gap(first['_bearings'][0], e['bearing']):.0f} apart "
                             f"(more than {SAME_DEST_DEG}), so they stay two boxes -- check "
                             f"that both really are the same {label}")
            box = {"entry": e, "route": e["route"], "_bearings": [e["bearing"]], "members": [e]}
            boxes.setdefault(label, []).append(box)
            out.append(box)
            continue
        box["members"].append(e)
        box["_bearings"].append(e["bearing"])
    # ONE NAME, ONE BOX (the fifth sample, 1 December). A name kept apart above would
    # still print twice, which a reader takes for two ways to one place. Where a box's
    # name was lifted to a parent, it goes back to its own end's name (Great Malvern's
    # "The Malverns" twice was Malvern Link and Malvern Wells); where that cannot make
    # the names differ, both stay and kept_apart says so for review.
    for label, group in boxes.items():
        if len(group) < 2:
            continue
        owns = [b["entry"].get("_own") for b in group]
        if all(o and o != label for o in owns) and len(set(owns)) == len(owns) and                 not any(o in boxes for o in owns):
            for b, o in zip(group, owns):
                e = b["entry"]
                e["label"] = o
                e["stops"] = [p for p in e["stops"][:-1] if p != o] + [o]
            apart.append(f"{label}: two sides of town, so each box takes its own end's name: "
                         f"{', '.join(owns)}")
    roads = {id(b): _by_road(b["members"]) for b in out if "members" in b}
    while len(out) - len(roads) + sum(map(len, roads.values())) > limit:
        pairs = [(_rejoin_cost(g[i], g[j]), n, i, j) for n, g in enumerate(roads.values())
                 for i in range(len(g)) for j in range(i + 1, len(g))]
        if not pairs:
            break
        _cost, n, i, j = min(pairs)
        g = list(roads.values())[n]
        order = [id(m) for m in next(x for x in out if id(x) == list(roads)[n])["members"]]
        g[i] = sorted(g[i] + g.pop(j), key=lambda m: order.index(id(m)))     # the lead is still the first in route order
    result = []
    for item in out:
        if "members" not in item:
            result.append(item)
            continue
        for members in roads[id(item)]:
            result.append(_one_spoke(members))
    return result, apart


def sheet_refused(verdict):
    """Would the sheet spread_choice.js chose be refused? True when a box or badge lies under a
    panel, or the sheet refused to draw something. A "How to use this map" panel with no room is
    left off and refuses nothing (engine 1.2.24)."""
    d = verdict.get(verdict.get("choice") or "") or {}
    return bool(d.get("silent") or d.get("blocked"))


def rejoin_until_it_fits(n_spokes, spokes_at, verdict_on):
    """The split spokes with the cheapest splits joined again, one at a time, until the sheet is
    not refused -> (spokes, verdict), or None when joining does not help.

    A spoke more can take the room a panel needs: Latchingdon's ninth put the Operators panel
    over Chelmsford, so a place that had a sheet lost it (claude-skills #475). None keeps the split sheet: it was not the splits."""
    for limit in range(n_spokes - 1, 0, -1):
        spokes = spokes_at(limit)
        if len(spokes) > limit:
            return None                      # nothing left to join
        v = verdict_on(spokes)
        if v.get("choice") and not sheet_refused(v):
            return spokes, v
    return None


def _one_spoke(members):
    """The spoke these entries share, or the entry itself when it is alone."""
    lead = members[0]
    if len(members) == 1:
        return lead
    routes = []
    for m in members:
        for r in (m.get("routes") or [m["route"]]):
            if r not in routes:
                routes.append(r)
    merged = {**lead, "bearing": _mean_bearing([m["bearing"] for m in members]),
              "stops": _thin(_common(members)) + [lead["label"]],
              "_legs": [(m["route"], m.get("_from"), m.get("_to")) for m in members]}
    if len(routes) > 1:
        merged["routes"] = routes
    else:
        merged.pop("routes", None)
    return merged


def decollide_bearings(spokes, min_gap=20):
    """Nudge spokes apart so two destinations don't overprint.

    gen_external_radial.js drops or overlaps a lozenge that collides with another,
    which is how Ramsey's 303 and 305 (both Huntingdon, both bearing 201) became
    one unreadable stack. These are genuinely distinct services, so merging them
    would be an unfounded real-world claim -- spreading them is not.
    """
    for _ in range(40):
        order = sorted(spokes, key=lambda s: s["bearing"] % 360)
        moved = False
        # The last pair is the one ACROSS NORTH, last round to first. Without it Nailsworth's
        # Stroud at 0 and Gloucester at 355 were never measured and printed 5 degrees apart
        # (buses-data plan T4); six of T3's sheets had a pair under 20 there too.
        for i in range(len(order) if len(order) > 1 else 0):
            j = (i + 1) % len(order)
            gap = (order[j]["bearing"] - order[i]["bearing"]) % 360
            if gap < min_gap:
                shift = (min_gap - gap) / 2 + 0.5
                order[i]["bearing"] = (order[i]["bearing"] - shift) % 360
                order[j]["bearing"] = (order[j]["bearing"] + shift) % 360
                moved = True
        if not moved:
            break
    for s in spokes:
        s["bearing"] = round(s["bearing"]) % 360
    return spokes


def pin_north(draft):
    """A NEW map is drawn north up (buses-data OA-454, Peter, 2026-09-23).

    Without `design.fixedOrientation` gen_internal.js turns the sheet by PCA to
    fill A4 and re-derives the angle every build, so a route change can swing a
    sheet between versions and a reader cannot check it against the ground --
    11 of 21 internal sheets were turned more than 40 degrees. The decision was
    "north up unless there is definitely a better orientation", so the drafter
    writes "north" and a person who finds a better angle replaces it. A value
    already present is somebody's decision and is left alone.
    """
    design = draft.setdefault("design", {})
    design.setdefault("fixedOrientation", "north")
    return draft


def _bearing(la1, lo1, la2, lo2):
    y = math.sin(math.radians(lo2 - lo1)) * math.cos(math.radians(la2))
    x = (math.cos(math.radians(la1)) * math.sin(math.radians(la2))
         - math.sin(math.radians(la1)) * math.cos(math.radians(la2)) * math.cos(math.radians(lo2 - lo1)))
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def termini_for_route(chain, ll, prefix, namer, town=None, path=None, notes=None):
    """internalRoads.termini entry: the place each drawn tail heads towards.

    Only a place some journey runs TO from the town: an arrow "to Winstanley Park" where the
    bus only arrives from it is false, and an exit without a name is only a fact left out.

    Under internalRoads a single-ended destination auto-routes to whichever
    frame-cut tail exists (see the s2-geometry gotcha), so a route with one
    out-of-town end needs only one key. Both ends are given when they differ.
    """
    dirs = chain.get("canonical") or chain.get("directions") or []
    if not dirs:
        return None

    def inside(a):
        v = namer.in_town(a, town) if town else None
        return a.startswith(prefix) if v is None else v
    # The direction match_routes.js draws: the first, unless it has fewer than two
    # stops in town, and then the one with most. Naming the ends off the first while
    # the line came from another printed Washford's "to Taunton" at its Minehead end
    # (the fifth sample, 1 December).
    count = lambda d: sum(1 for a in d["stops"] if a in ll and inside(a))
    drawn = drawn_direction(dirs, path)
    if drawn is None:
        drawn = dirs[0] if count(dirs[0]) >= 2 else max(dirs, key=count)
    stops = [a for a in drawn["stops"] if a in ll]
    if len(stops) < 2:
        return None
    ends = {}
    for key, a in (("start", stops[0]), ("end", stops[-1])):
        if inside(a):
            continue                                  # that tail terminates in town
        if "reach" in chain and not _leaves_for(a, chain["reach"], namer, ll, town):
            continue                                  # the bus only comes from there
        nm, ok = namer.terminus(a, ll[a][0], ll[a][1], town=town)
        if nm:
            ends[key] = nm if ok else f"{nm} <check>"
    if len(set(ends.values())) == 1 and len(ends) == 2:
        ends.pop("start")                             # circular-ish: one label is enough
    if path:
        ends = unstrand_ends(ends, path, {"start": stops[0], "end": stops[-1]}, ll, notes)
    return ends or None


def drawn_direction(dirs, path):
    """The direction match_routes.js DREW, read off the line it drew -> dir or None.

    termini_for_route() used to GUESS it (the first direction, unless that had fewer than
    two stops in town), and the guess was wrong for three of Huntingdon's thirteen lines on
    its first public sheet (2-3 December 2026): T1, X3 and 66 had their far place written on
    the side whose line stops at the bus station, so sheetEndNames printed "Cambridge" and
    "St Neots" in the middle of the town, and the real exits went uncaptioned (plan C15 item
    3). routes_paths.json says where along the drawn line each stop fell (`stopT[atco].i`),
    so the drawn direction is the one whose stops come in that order. None when the path
    names fewer than two of any direction's stops, and the old guess stands.
    """
    st = (path or {}).get("stopT") or {}
    best, best_score = None, None
    for d in dirs:
        idx = [st[a]["i"] for a in d.get("stops") or [] if a in st]
        if len(idx) < 2:
            continue
        score = sum((b > a) - (b < a) for a, b in zip(idx, idx[1:]))
        if best_score is None or score > best_score:
            best, best_score = d, score
    return best if best_score is not None and best_score > 0 else None


WAY_KM = 0.1      # a matched way out this near the drawn line's exit is the same road
WAY_DEG = 45      # ...or, where it was not matched that far, leaving this near its bearing


def line_exit(path, side, anchor_ll, reach_km):
    """Where a drawn line leaves the town by `side` -> ([lat, lon], bearing it leaves on), or None
    when that side ends in the town or the line never comes in. A line that starts at its route's
    own terminus, 3 km out, crosses the edge of the sheet like any other (Troon's 49S)."""
    pts = (path or {}).get("pts") or []
    if len(pts) < 2:
        return None
    out = pts if side == "end" else pts[::-1]
    inside = [i for i, p in enumerate(out) if km_between(*anchor_ll, *p) <= reach_km]
    if not inside or (inside[-1] == len(out) - 1
                      and not path.get("contStart" if side == "start" else "contEnd")):
        return None
    i = min(inside[-1] + 1, len(out) - 1)
    j = i - 1
    while j > 0 and km_between(*out[j], *out[i]) < 0.2:
        j -= 1
    return out[i], _bearing(*out[max(j, 0)], *out[i])


def _km_to_leg(p, a, b):
    kx, ky = 111.32 * math.cos(math.radians(p[0])), 111.32
    ax, ay = (a[1] - p[1]) * kx, (a[0] - p[0]) * ky
    dx, dy = (b[1] - a[1]) * kx, (b[0] - a[0]) * ky
    n = dx * dx + dy * dy
    t = max(0.0, min(1.0, -(ax * dx + ay * dy) / n)) if n else 0.0
    return math.hypot(ax + t * dx, ay + t * dy)


def only_comes_in(path, ways, way_lines, anchor_ll, reach_km):
    """Does the drawn line START on a road no journey leaves the town by?

    The line is one direction's, so its end is a way out by construction and its start is a way
    IN. On an ordinary road the bus goes back the same way and a "to X" there is true. Round a
    one-way loop it does not: Ramsey's X31 comes in by Forty Foot and goes out by Bury and Upwood
    (17 December 2026), and the sheet sent a reader for Peterborough to the wrong road.

    `ways` are chain["ways"], every distinct road out some journey takes; `way_lines` the same
    matched to the roads (way_lines()), None where too little of one is on the road graph. A way
    that was not matched as far as it goes is judged by its bearing, in the line's favour: a
    caption is taken off, or a line turned round, only on evidence."""
    ex = line_exit(path, "start", anchor_ll, reach_km)
    if not ex or not ways:
        return False
    at, away = ex
    for way, line in zip(ways, way_lines):
        for a, b in zip(line or [], (line or [])[1:]):
            if _km_to_leg(at, a, b) <= WAY_KM and _bearing_gap(_bearing(*a, *b), away) < 90:
                return False
        # Only what comes AFTER the way has been in the town is out of it: St Ives' 301V has a
        # journey in from Holywell that ends at the Bus Station, and it is no way out.
        inside = next((i for i, p in enumerate(way) if km_between(*anchor_ll, *p) <= reach_km), 0)
        beyond = [p for p in way[inside:] if km_between(*anchor_ll, *p) > reach_km]
        seen = line[-1] if line else anchor_ll
        if beyond and km_between(*anchor_ll, *seen) <= reach_km and any(
                _bearing_gap(_bearing(*anchor_ll, *p), _bearing(*anchor_ll, *at)) < WAY_DEG for p in beyond[:1]):
            return False
    return True


def way_to_draw(dirs, drawn, judge):
    """Which direction to draw where the drawn one starts on a road the bus only comes in by -> its
    index, or None to keep it. `judge(i)` is True when direction i would do the same, None when it
    draws no line or ends in the town: the line turned round must go somewhere."""
    return next((i for i in range(len(dirs)) if i != drawn and judge(i) is False), None)


def way_lines(s2, jobs):
    """Match stop chains onto S2's road graph as match_routes.js draws a route -> {key: path}.

    `jobs` is {key: [[lat, lon], ...]}. The matcher is the engine's own, run in a scratch folder
    holding the same roads, so a way out and the line it is compared with are laid by one rule."""
    tmp = tempfile.mkdtemp(prefix="way-lines-")
    try:
        ll, chains = {}, {}
        for key, way in jobs.items():
            ids = [f"{key}:{i}" for i in range(len(way))]
            ll.update(zip(ids, way))
            chains[key] = ids
        for name, doc in (("atco2ll.json", ll), ("routes_intown_atco.json", chains),
                          ("routes_full_atco.json", {k: {"directions": [{"name": k, "stops": v}]}
                                                     for k, v in chains.items()})):
            with open(os.path.join(tmp, name), "w", encoding="utf-8") as fh:
                json.dump(doc, fh)
        shutil.copy(os.path.join(s2, "roads_geo.json"), tmp)
        # Its notes are about stops far from a line, which a way out cut short always has.
        p = subprocess.run(["node", os.path.join(HERE, "match_routes.js")], cwd=tmp,
                           env=dict(os.environ, LEAFLET_DIR=tmp), capture_output=True, text=True, encoding="utf-8")
        if p.returncode:
            raise SystemExit(f"matching the ways out of town failed:\n{p.stderr}")
        with open(os.path.join(tmp, "routes_paths.json"), encoding="utf-8") as fh:
            return json.load(fh)["routes"]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def ways_out(s2, chains, ll, anchor_ll, reach_km):
    """The one-way loops whose line would be drawn along the way in -> ({route: direction to draw
    instead}, {route: its ways out, matched})."""
    with open(os.path.join(s2, "routes_paths.json"), encoding="utf-8") as fh:
        paths = json.load(fh)["routes"]
    jobs = {}
    for r, c in chains.items():
        jobs.update({f"{r}|way|{i}": w for i, w in enumerate(c.get("ways") or [])})
        jobs.update({f"{r}|dir|{i}": [ll[s] for s in d["stops"] if s in ll] for i, d in enumerate(c["directions"])})
    got = way_lines(s2, jobs)
    first, lines = {}, {}
    for r, c in chains.items():
        ways = c.get("ways") or []
        lines[r] = [(got.get(f"{r}|way|{i}") or {}).get("pts") for i in range(len(ways))]
        if not only_comes_in(paths.get(r), ways, lines[r], anchor_ll, reach_km):
            continue

        def judge(i):
            line = got.get(f"{r}|dir|{i}")
            if not line or not line_exit(line, "end", anchor_ll, reach_km):
                return None
            return only_comes_in(line, ways, lines[r], anchor_ll, reach_km)
        dirs = c["directions"]
        drawn = drawn_direction(dirs, paths[r])
        i = way_to_draw(dirs, dirs.index(drawn) if drawn in dirs else 0, judge)
        if i is not None:
            first[r] = i
    return first, lines


STRAND_KM = 1.0   # an on-sheet line end this far short of the place it would name is not that place


def unstrand_ends(ends, path, end_stop, ll, notes=None):
    """A terminus name never sits mid-map (plan C15 item 3) -> ends.

    A side whose drawn line ENDS on the sheet (routes_paths.json contStart/contEnd false)
    prints its name beside the line's end (sheetEndNames). That is right when the line ends
    at the place -- B's end at Hinchingbrooke Park -- and wrong when it ends STRAND_KM or more
    short of it, because then the name labels some other street. Such a name moves to the
    other side when that side leaves the frame and has none, and otherwise is dropped, with a
    note for DRAFT-REVIEW.md: an unnamed end is a fact left out, a misplaced one is false.
    """
    pts = (path or {}).get("pts") or []
    if not pts:
        return ends
    tip = {"start": pts[0], "end": pts[-1]}
    cont = {"start": bool(path.get("contStart")), "end": bool(path.get("contEnd"))}
    out = dict(ends)
    for side in ("start", "end"):
        name, stop = out.get(side), end_stop.get(side)
        if not name or cont[side] or stop not in ll:
            continue
        km = km_between(tip[side][0], tip[side][1], ll[stop][0], ll[stop][1])
        if km < STRAND_KM:
            continue
        other = "end" if side == "start" else "start"
        out.pop(side)
        if cont[other] and not out.get(other):
            out[other] = name
            why = f"moved to the {other}, where the line leaves the sheet"
        else:
            why = "left off"
        if notes is not None:
            notes.append(f"\"{name}\" was not printed where the line ends on the sheet, {km:.1f} km short of "
                         f"it: {why}")
    return out


# THE FRAME (buses-data plan T3, 2026-11-29). How much of a place the internal sheet
# shows was decided by the anchor's ATCO prefix -- an authority's filing block, not a
# town -- and the Phase 1 trial drew a junction at 50 m (Cheddleton, Upper Saxondale), a
# 100 m strip (Babraham), and the bus station off the sheet or under a panel (Matlock,
# Nailsworth, Folkestone). The drafter now says what the town is by DISTANCE: every stop
# within the serve reach of the anchor -- the same three quarters of the radius #414
# uses to decide that a route is the town's at all -- is in town and in the frame, and
# the frame always holds FRAME_MIN_HALF_KM of ground either side of the anchor.
FRAME_MIN_HALF_KM = 0.5
EXIT_ROOM_MM = 14            # internalRoads.fitMargin for a draft: see internal_roads_block()


def town_reach_km(radius_km, serve_km=None):
    """How far from the anchor a stop is in the town, in km: the serve reach."""
    return round(serve_km if serve_km is not None else radius_km * 0.75, 3)


HUB_HALF_KM = 0.35   # ground kept either side of the busiest stop (plan C16 item 7)


def hub_square(intown, ll, anchor_ll, reach_km, in_town=None):
    """The corners of a square HUB_HALF_KM either side of the hub -> [[lat, lon]], or [] where
    the hub is the anchor. frame_include() says what the hub is."""
    served = {}
    for r, atcos in (intown or {}).items():
        for a in atcos or []:
            if a in ll:
                served.setdefault(a, set()).add(r)
    near = [(len(rs), -km_between(anchor_ll[0], anchor_ll[1], ll[a][0], ll[a][1]), a)
            for a, rs in served.items()
            if km_between(anchor_ll[0], anchor_ll[1], ll[a][0], ll[a][1]) <= reach_km
            and (in_town is None or in_town(a) is not False)]
    if not near:
        return []
    _, neg_d, hub = max(near)
    if -neg_d <= 0.05:
        return []
    la, lo = ll[hub]
    dla, dlo = HUB_HALF_KM / 111.32, HUB_HALF_KM / (111.32 * math.cos(math.radians(la)))
    return [[la - dla, lo - dlo], [la - dla, lo + dlo], [la + dla, lo - dlo], [la + dla, lo + dlo]]


def frame_include(intown, ll, anchor_ll, features, features_geo, reach_km, in_town=None):
    """internalRoads.fitAround.include for a drafted town -> [[lat, lon]] (plan C16 item 7).

    fitAround fits the frame to every drawn stop within reach of the anchor and a square
    round the anchor. On Huntingdon's first public sheet that put the bus station, where
    every route meets, on the bottom edge with its badges piled against the footer, and
    cut off the River Great Ouse 300 m beyond it, which the hand-built map draws along its
    foot. Two things are added, both only inside the town's reach, so the frame never
    grows past what the town already is:

    - a square HUB_HALF_KM either side of the HUB, the in-reach stop served by the most
      drawn routes (ties to the one nearest the anchor). Where the hub is the anchor the
      anchor's own square already does this, and nothing is added. The hub must be the
      town's own stop: `in_town(atco)` False rules a stop out (None, NaPTAN not knowing,
      keeps it). Isham's busiest in-reach stop is in Burton Latimer, 1.16 km off, and
      framing it packed Burton Latimer's badges against the edge (T6 edge-crowd, the
      c16-first sample); Huntingdon's bus station, 1.03 km from an anchor NaPTAN calls
      Newtown, is in Huntingdon and stays;
    - for each water feature the sheet draws, the point of its line nearest the anchor,
      so the river or canal a reader steers by is on the sheet and not just past its edge.
    """
    out = hub_square(intown, ll, anchor_ll, reach_km, in_town)
    for f in features or []:
        if f.get("type") not in WATER_TYPES:
            continue
        best = None
        for seg in features_geo.get(f.get("key"), []):
            for p in seg:
                d = km_between(anchor_ll[0], anchor_ll[1], p[0], p[1])
                if best is None or d < best[0]:
                    best = (d, p)
        if best and best[0] <= reach_km:
            out.append([best[1][0], best[1][1]])
    return [[round(p[0], 6), round(p[1], 6)] for p in out]


def public_sheet_keys(draft, page_name):
    """publicSheet and the footer's address and QR code for a drafted town -> draft.

    A function since engine release 3 because the internal sheet's footer is the bottom of
    its frame, and the complexity gate works the frame out before S3 writes routes.json
    (frame_config())."""
    # ...and what it is for the public: generated, dated, not checked by a person, with the
    # licence and the town's page (page.js publicSheet). `stage.js stamps` adds the date.
    draft["publicSheet"] = {"page": public_page(page_name), "release": ENGINE_RELEASE}
    # THE QR CODE (plan C16 item 11, engine 1.2): a sheet pinned up in a shelter is read by
    # someone with a phone, and the address alone asks them to type it. footer.js has drawn a
    # code from design.sheetUrl since August (14 mm, the hand maps' size); the drafter now points
    # it at the town's page, and page.js then drops the address from the date line, where the
    # code's own address line says it instead.
    draft.setdefault("design", {})["sheetUrl"] = draft["publicSheet"]["page"]
    draft["design"]["sheetUrlLabel"] = PUBLIC_URL_LABEL
    # fitUrl: a long address shrinks rather than push a word of the notes onto a line of its
    # own, as "busmaps.uk/st-ives-huntingdonshire" did to St Ives' date line.
    draft["design"]["sheetQr"] = {"mm": 14, "fitUrl": True}
    return draft


def frame_slide(intown, chains, ll, anchor_ll, reach_km, prefixes, namer, town, in_town=None):
    """internalRoads.fitAround.slide for a drafted town -> dict or None (engine 1.2.22).

    The frame is centred on the stops in reach, a neighbouring village's among them, and St
    Ives' 300, which never leaves the town, ran off the top of it (Peter, 30 December 2026).
    Where a drawn route stays in town -- stays_in_town(), the test that titles it "Town
    Service" -- frame_slide.js may slide the frame, at the same scale, until the whole of it
    shows. This says which routes, and what must stay on the sheet while it does: the town's
    own stops, and the hub's square. A neighbouring place's stops are not listed, so they are
    the first to give way. None where no route stays in town, so no other town's config changes."""
    routes = [r for r in intown if stays_in_town((chains or {}).get(r) or {}, ll, prefixes, namer, town)]
    if not routes:
        return None
    keep = sorted({a for atcos in intown.values() for a in atcos or []
                   if a in ll and own_stop(a, prefixes, namer, town)})
    out = {"routes": routes, "keep": keep}
    hub = hub_square(intown, ll, anchor_ll, reach_km, in_town)
    if hub:
        out["hold"] = [[round(p[0], 6), round(p[1], 6)] for p in hub]
    return out


def frame_the_ground(block, s2, ll, anchor_ll, features, features_geo, reach, prefixes, namer, town):
    """fitAround's `include` and `slide`, for S3 and for the gate's frame alike -> block."""
    def read(name):
        with open(os.path.join(s2, name), encoding="utf-8") as fh:
            return json.load(fh)
    intown = read("routes_intown_atco.json")

    def in_town(s):
        return (namer.in_town(s, town) or namer.of_town(s, town)) if town and namer.locality(s)[0] else None
    include = frame_include(intown, ll, anchor_ll, features, features_geo, reach, in_town=in_town)
    if include:
        block["fitAround"]["include"] = include
    slide = frame_slide(intown, read("routes_full_atco.json"), ll, anchor_ll, reach, prefixes, namer, town,
                        in_town) if town else None
    if slide:
        block["fitAround"]["slide"] = slide
    return block


# NaPTAN's spellings of it: "Park and Ride", "Park & Ride", "Park-and-Ride", "Park + Ride",
# "Park Ride", "P&R", "P & R", "P+R".
PARK_AND_RIDE = re.compile(r"\bpark\W*(?:and\W*)?ride\b|\bp\s?[&+]\s?r\b", re.IGNORECASE)


def park_and_ride_stops(intown, names, anchor=None):
    """routes.json's `namedStops`: the drawn stops NaPTAN calls a park and ride -> [{label, stops}].

    named_stops.js prints the name beside the dot. "The Busway" is dropped: it is the road the
    stop is on, and it is in the name of every stop of the Cambridgeshire guided busway. One
    place is named once however its stops spell it -- Girton's sheet has "Madingley Rd
    Park-and-Ride" and "Madingley Road Park & Ride", Clyst St Mary's "Honiton Road P&R" and
    "Opposite Honiton Road Park & Ride" -- by the spelling most of its stops use, and a place
    the anchor is one of has its name already. `names` is {ATCO: NaPTAN CommonName}."""
    places = {}
    for a in sorted({a for atcos in intown.values() for a in atcos or []}):
        nm = (names.get(a) or "").strip()
        if PARK_AND_RIDE.search(nm):
            label = re.sub(r"^(?:the\s+)?busway\b[\s,:-]*", "", nm, flags=re.IGNORECASE) or nm
            key = PARK_AND_RIDE.sub("park and ride", label).casefold()
            key = re.sub(r"\brd\b", "road", re.sub(r"^(?:opposite|opp|adjacent|adj|near|nr)\b\W*", "", key))
            places.setdefault(key, []).append((a, label))
    out = []
    for got in places.values():
        labels = [x for _, x in got]
        if anchor not in [a for a, _ in got]:
            out.append({"label": min(labels, key=lambda x: (-labels.count(x), len(x))), "stops": [a for a, _ in got]})
    return out


def naptan_common_names(naptan_db, atcos):
    """{ATCO: CommonName} for the stops asked about, {} without a register."""
    want = set(atcos)
    if not want or not naptan_db or not os.path.exists(naptan_db):
        return {}
    con = sqlite3.connect(naptan_db)
    try:
        return {a: n for a, n in con.execute("SELECT ATCOCode, CommonName FROM naptan") if a in want}
    finally:
        con.close()


def frame_config(draft, s2, ll, anchor_ll, features_geo, namer, town, page_name, reach, prefixes=()):
    """The routes.json keys the internal sheet's frame is worked out from -> dict (engine
    release 3, buses-data plan item 19).

    complexity_score.js counts K5 and D5 over the sheet's frame (sheet_frame.js), and it
    scores at the end of S2, before S3 writes routes.json. So the drafter hands it these:
    the anchor and prefix, `design` as pin_north(), frame_the_town() and public_sheet_keys()
    leave it, and `internalRoads` as internal_roads_block() writes it with the hub and the
    river included. They are built by the same functions S3 calls, and S3 checks the frame
    again from the routes.json it wrote (check_frame()), so the two cannot drift apart
    unseen. `termini` do not move the frame and are left out."""
    rj = {"anchor": draft["anchor"], "design": copy.deepcopy(draft.get("design") or {})}
    for k in ("atcoPrefix", "internalZoom", "checkedAt"):
        if k in draft:
            rj[k] = copy.deepcopy(draft[k])
    pin_north(rj)
    frame_the_town(rj)
    rj["unreviewedDraft"] = True
    public_sheet_keys(rj, page_name)
    # `stage.js stamps` writes the date into S4's routes.json from the run folder's name,
    # and page.js refuses a public sheet without it. Its line is in the footer, whose top is
    # the frame's bottom, so the frame is worked out with today's, as S4 will carry it.
    today = date.today()
    rj["publicSheet"]["generated"] = f"{today.day} {MONTHS[today.month - 1]} {today.year}"
    rj["internalRoads"] = internal_roads_block({}, (), reach)
    frame_the_ground(rj["internalRoads"], s2, ll, anchor_ll, draft.get("features"), features_geo, reach,
                     prefixes, namer, town)
    return rj


MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
          "October", "November", "December"]   # sheet_stamps.js generatedDate()'s


def check_frame(s4, complexity):
    """Stop the build if the gate counted a different frame from the one the sheet is drawn in.

    complexity_score.js scored S2 against frame_config()'s keys, before routes.json existed.
    Here the frame is worked out again from the routes.json the sheet is drawn from, stamps
    and all, by the same function gen_internal.js draws with (sheet_frame.js), and the two
    viewports must be the same numbers. If a later change moves a frame key in S3 and not in
    frame_config(), the gate would have passed or refused a town on a frame nobody drew."""
    want = (complexity.get("frame") or {}).get("viewport")
    if want is None:
        raise SystemExit("complexity gate: the score carries no frame, so it was not counted over the "
                         "sheet: " + json.dumps(complexity.get("frame")))
    p = subprocess.run([shutil.which("node") or "node", os.path.join(HERE, "complexity_score.js"),
                        "--dir", s4, "--json", "--no-fail"], capture_output=True, text=True, encoding="utf-8")
    try:
        got = (json.loads(p.stdout).get("frame") or {}).get("viewport")
    except ValueError:
        got = None
    if got is None or any(abs(got[k] - want[k]) > 1e-9 for k in want):
        raise SystemExit("complexity gate: the frame it counted is not the frame the sheet is drawn in "
                         f"(scored {json.dumps(want)}, drawn {json.dumps(got)}): frame_config() and S3 "
                         "have drifted apart; see draft_town.py frame_config()\n" + (p.stderr or ""))


def frame_the_town(draft):
    """design.keyDrawnOnly and design.landmarkRule, the drafter's two sheet defaults.

    keyDrawnOnly: the Key lists only symbols the sheet draws (plan T3).

    The OpenStreetMap pull covers about 2 km round the centre and the frame less,
    so a drafted Key listed what the pull found: Matlock's hospital, library and
    theatre, and the whole Key over Cheddleton's and Babraham's junctions. A value
    already present is somebody's decision and is left alone.
    """
    draft.setdefault("design", {}).setdefault("keyDrawnOnly", True)
    # design.exitRowsMax (the fifth sample): at most three destination rows at one exit
    # of the internal sheet; East Farleigh stacked five down its west edge.
    draft["design"].setdefault("exitRowsMax", 3)
    # design.laneRibbon and laneTrim (the fifth sample): a route's own out-and-back is
    # folded onto one line, and a lane's swallowtail at a tight corner is cut. Swanley's
    # S12, 477 and D77 run into Bartholomew Way for Asda and back, and its 429 and D30
    # up Station Approach and back; each was drawn as a hairpin with its legs on
    # opposite sides of the road, and together they tied a knot at the High Street
    # junction where no line could be followed. Both keys shipped on Beaconsfield.
    draft["design"].setdefault("laneRibbon", True)
    draft["design"].setdefault("laneTrim", True)
    # design.landmarkRule (plan T5): candidates, scores and a per-sheet budget replace
    # every landmark decision; landmark_rule.js says how.
    draft["design"].setdefault("landmarkRule", True)
    # design.exitInFrame (engine 1.2, plan C16): a "to X" caption stays inside the map
    # frame. Soham's "to Cambridge" ran 1.5 mm past it once the QR footer made the map
    # taller, and T6's text-clipped refused the sheet.
    draft["design"].setdefault("exitInFrame", True)
    # design.roadNamesInFrame (engine 1.2): the same for a road name. New Alresford's
    # "Bighton Road" sat on the frame's top edge once the frame held the river.
    draft["design"].setdefault("roadNamesInFrame", True)
    # design.roadNameOneRun: a road name labels the one stretch of it inside the frame,
    # not the centroid of every road of that name the lines pass along. Chatteris's
    # "High Street" (12 Dec 2026) was the centroid of five villages' High Streets and
    # sat beside a drain, 800 m from the street.
    draft["design"].setdefault("roadNameOneRun", True)
    # design.anchorEndsKey: a Key row, the anchor's square, naming the routes that end
    # there, where no end badge is drawn. Chatteris's T7 and 303 end at East Park Street
    # and its sheet of 12 Dec 2026 never said so.
    draft["design"].setdefault("anchorEndsKey", True)
    # design.anchorMark: the anchor's square only where that row explains it; an ordinary
    # stop dot anywhere else (anchor_mark.js). 27 of 33 towns on the 1.2.17 contact sheets
    # had a square nothing explained.
    draft["design"].setdefault("anchorMark", "explained")
    # design.stopDotMaxM: no stop dot on a line that passes further than this from the stop.
    # A route has one drawn line, and a stop only its other version calls at was put at the
    # line's nearest point: 1 dot in 31 over 709 places, 2.4 km out at Loftus. Nearly every
    # honest dot is within 60 m, the rest being stops inside bus stations.
    draft["design"].setdefault("stopDotMaxM", 75)
    return draft


def internal_roads_block(termini, merged_away=(), reach_km=None):
    """routes.json's `internalRoads` for a drafted town -> dict.

    `terminiLiteral: True` because termini_for_route() reads "start" and "end" off
    the chain's canonical direction, which is the direction match_routes.js draws
    the line in, so each side's label belongs on that side's cut and nowhere else.
    Without it the engine's single-tail rule, written for hand configs whose author
    cannot know the matcher's direction, moves a label to whichever cut exists and
    reads "end" first: Chard's 95 (start Taunton, end Merriott, cut only at the
    Taunton end) printed "to Merriott" on the road to Taunton, and Chudleigh
    Knighton, Folkestone, Yatton and Bedlington did the same (buses-data
    Development Docs/phase1-zero-touch-rerun_2026-11-28.md).

    `sheetEndNames: True` because those same values are each end's OWN place, read
    off its far stop, so a side whose line ends on the sheet can print its name
    beside the terminus badge (frame_gaps.js sheetEndNames()). A hand config's
    termini are destination captions instead -- High Wycombe Aldi's 27, a loop from
    the Post Office, has `end: "Totteridge"` -- so the key is the drafter's alone
    and not implied by terminiLiteral.

    `fitAround` (plan T3) when `reach_km` is given: the frame is fitted to every
    drawn stop within reach_km of the anchor, the anchor, and a square
    FRAME_MIN_HALF_KM either side of it (fit_set.js says why).

    `fitMargin` EXIT_ROOM_MM: the ground between the outermost in-town stop and the
    frame edge. The engine's 4 mm, set for hand-built maps whose exits a person
    places, left an exit's arrowhead, 6.6 mm badge row and "to X" caption nowhere to
    go but on top of the town's own lines: eight of the third sample's fifteen faulty
    sheets were labels and badges stacked at an edge (buses-data plan, 30 November
    2026). With 14 mm each exit sits on a stretch of its own tail. Measured over the
    third sample's 31 sheets, regenerated: Wrecclesham's densest 40 x 12 mm edge strip
    went from 23 marks to 6 and Yeadon's from 14 to 4, and judged as sheets, Yeadon,
    Wrecclesham and Brimington read better; 10 mm did about half as much. The cost is
    scale: the town is drawn about 90% as large.

    `caseDrawnLanes` (engine 1.2.7): the grey edge follows the lines drawn, not the routes
    matched to the road. St Ives' Somersham Road had a band as wide as five buses round the
    two that are drawn there.
    """
    block = {"focus": {"coreKm": 0.9, "comp": 0.3},
             "roadLabelMax": 16, "badgeEvery": 70,
             "termini": {r: t for r, t in termini.items() if r not in merged_away},
             "terminiLiteral": True, "sheetEndNames": True, "fitMargin": EXIT_ROOM_MM,
             "caseDrawnLanes": True}
    if reach_km:
        block["fitAround"] = {"radiusKm": reach_km, "minHalfKm": FRAME_MIN_HALF_KM}
    return block


def through_routes(chains, prefixes, town_stops=()):
    """The routes whose journeys pass THROUGH the town -> set.

    A route is through when one of its drawn patterns (gtfs_full_chains' modal pattern
    per direction) calls outside the town both before and after its stops in the town:
    Chatteris's 302 runs March - Chatteris - St Ives and its ZIP2 March - Chatteris -
    Ely. One that starts or ends in the town, whichever way it goes out, is not."""
    prefixes = (prefixes,) if isinstance(prefixes, str) else tuple(prefixes)
    town_set = set(town_stops or ())

    def _in(sid):
        return sid.startswith(prefixes) or sid in town_set
    out = set()
    for route, c in chains.items():
        for d in c.get("directions") or []:
            stops = d.get("stops") or []
            idx = [i for i, sid in enumerate(stops) if _in(sid)]
            if idx and idx[0] > 0 and idx[-1] < len(stops) - 1:
                out.add(route)
                break
    return out


NEAR_END_KM = 2.5      # an end stop this near the middle of the place it is named after is in it


def near_ends(chain, ll, namer, town):
    """The places outside the town this route ends IN -> set, for describe_route()'s `near`.

    terminus() lifts a suburb to its city, which is right for a bus going there. Nether Poppleton's
    5 ends at Acomb Library, filed under York and on the far side of the village from it, and "York
    – Nether Poppleton – Strensall" sends a reader the wrong way. So the place's own ONS point must
    be near the end stop. The town's own suburbs (Chapel Brow, Billinge) are no other place."""
    out = set()
    for d in chain.get("canonical") or chain.get("directions") or []:
        stops = [a for a in d["stops"] if a in ll]
        for a in {*stops[:1], *stops[-1:]}:
            if namer.of_town(a, town):
                continue
            name, sure = namer.terminus(a, *ll[a], town=town)
            at = namer._ons(name, *ll[a]) if sure else []
            if any(km_between(*ll[a], p[0], p[1]) <= NEAR_END_KM for p in at):
                out.add(name)
    return out


def _one_name(a, b):
    """Is every word of one name in the other? "Blandford – Blandford Forum – Salisbury" and "Bishops
    Cleeve – Bishop's Cleeve – Cheltenham" name the town twice, and would be read as two places."""
    a, b = ({*_place_key(re.sub("['’]", "", x)).split()} for x in (a, b))
    return a <= b or b <= a


def describe_route(route, town, externals, termini, lead_of=None, through=None, titles=None, near=None):
    """The Services panel's title for a route, in the house form -> str.

    "<Town> – A" for one road out, "<Town> Town Service" for one that never leaves
    (Wisbech's 66), and for two ends either "A – <Town> – B", when its journeys pass
    through the town (`through`, from through_routes()), or "<Town> – A / B", when they
    start or end in it and go out one way or the other. Without `through` every
    two-ended route is "<Town> – A / B" (March's 56, "March – Manea / Wisbech"), which
    is how every sheet read until 13 Dec 2026, when Peter read Chatteris's "Chatteris –
    St Ives / March" for a 302 that runs March - Chatteris - St Ives as a bus that goes
    to one or the other. The ends are the route's own spokes, or its LEAD's when it was
    merged onto another line; then the internal sheet's termini.

    `titles` is {route: title_facts()}, the words for a route no spoke draws, or for a circle.

    A through route can have one spoke: its other end is under a kilometre out, or a place too
    near to draw. `termini` still names it, and "<Town> – Stoke-on-Trent" for Talke's 36, which
    starts at Clough Hall in Kidsgrove, said the bus starts in Talke. termini_for_route() keeps an
    end only when it is outside the town, so two of them are a bus that passes through; `through`
    is not asked, because its stop-number block takes Clough Hall for Talke's. `near` is
    {route: near_ends()}, and only an end in it is named.

    What it never prints is the fallback it replaces: the first GTFS headsign, which is
    a stop ("Durham Road - South Street", "Middelburg Square F3", "BASFORD BRIDGE LANE
    BOT"), the town itself ("Matlock - Matlock" for a circular), or bootstrap's
    template placeholder ("Wendens Ambo - <dest>"). All three were printed on the
    Phase 1 trial's sheets (buses-data, 2026-11-28).
    """
    # A route is on a spoke as its lead OR as one of the badges one_box_per_destination()
    # stacked there; reading `route` alone titled Borrowash's 20 "Town Service".
    def _on(e, r):
        return e["route"] == r or r in (e.get("routes") or [])

    key = route
    if lead_of and not any(_on(e, route) for e in externals):
        key = lead_of.get(route, route)
    ends = []
    for e in externals:
        if _on(e, key) and e["label"] not in ends and "<check>" not in e["label"]:
            ends.append(e["label"])
    title = (titles or {}).get(key)
    if title and (not ends or title.startswith(CIRCULAR_FROM)):
        return title
    if len(ends) == 1 and (near or {}).get(key):
        both = list((termini.get(key) or {}).values())
        other = [v for v in both if v in near[key] and not any(_one_name(v, n) for n in (ends[0], town))]
        if ends[0] in both and other:
            return f"{other[0]} – {town} – {ends[0]}"
    if not ends:
        for v in (termini.get(key) or {}).values():
            if v and v != town and "<check>" not in v and v not in ends:
                ends.append(v)
    if not ends:
        return f"{town} Town Service"
    if len(ends) >= 2 and through and key in through:
        return f"{ends[0]} – {town} – {ends[1]}"
    return f"{town} – {' / '.join(ends[:2])}"


def route_destinations(routes, chains, ll, prefixes, anchor, namer, town, town_stops=()):
    """Where each route goes and the places along it, from S1's own facts -> the document.

    WHY. A public town page lists each bus's destinations and the places it reaches, read off
    the drawn sheet's config. A town refused by the census, stopped RED or refused by T6 has no
    sheet, and until 16 December 2026 its page could name no destination, because the spokes
    were worked out only after the first two refusals. So this is taken before any of them.

    It names places with the functions the sheet uses (spoke_for_route, describe_route), one
    set of spokes a route, and merges nothing: no sheet draws these, so there is no line or box
    to share. `spokes[].places` holds the places some spoke would tick, and a route is credited
    with every one of them it calls at, whether or not its own spoke had room for the tick.
    A name that could not be settled (`<check>`) is left out.

    TWO KINDS OF ROUTE GET NO SPOKE, OR PART OF ONE, AND ARE STILL READ HERE. One whose usual
    journeys in the feed all run INTO the town (High Wycombe's 158 from Marlow, St Ives' 69
    from Boxworth) is read backwards by route_arms(), which says whether any journey goes the
    other way; a place no bus runs to from the town is not among the places reached. One that
    leaves the town and comes back within a journey (St Ives' 9 by Hilton and Elsworth) has
    the stretch between read by _loop_arms(), and is "Circular via <its farthest place>" when
    it has no other end. "Town Service" is then true of what is left."""
    def in_town(a):
        v = namer.in_town(a, town)
        return a.startswith(prefixes) if v is None else v

    anchor_ll = ll.get(anchor)
    if not anchor_ll:
        raise ValueError(f"the anchor {anchor} has no position in the feed")
    through = through_routes(chains, prefixes, town_stops)
    where, arms_of = {}, []
    for r in routes:
        ch = chains.get(r) or {}
        if not ch.get("directions"):
            continue
        both = route_arms(ch, ll, prefixes, anchor_ll, namer, town)
        arms = both[0]
        loops = _loop_arms(ch, ll, anchor_ll, namer, town, in_town)
        arms_of += [(r, a) for a in arms + loops]
        ends = termini_for_route(ch, ll, prefixes, namer, town) or {}
        where[r] = describe_route(r, town, [{"route": r, "label": a["label"]} for a in arms],
                                  {r: ends}, None, through,
                                  {r: title_facts(ch, both, ll, prefixes, anchor_ll, namer, town)},
                                  {r: near_ends(ch, ll, namer, town)})
    ticked = {p for _r, a in arms_of for p in a["stops"]}
    spokes = []
    for r, a in arms_of:
        places = [p for p in a["called"] if p in ticked]
        if places:
            spokes.append({"routes": [r], "places": places})
    return {"where": where, "spokes": spokes}


def on_spoke(e, r):
    """Route r is on spoke e as its lead or as one of the badges stacked there."""
    return r in [e["route"], *(e.get("routes") or [])]


def _place_key(name):
    """A place name compared without case or punctuation: NaPTAN spells the town Shipston on Stour
    where the catalogue says Shipston-on-Stour, and "via Shipston on Stour" on Shipston's own sheet
    names the town as a place the route passes through."""
    return re.sub(r"[^a-z0-9]+", " ", str(name).lower()).strip()


def describe_via(route, town, externals, lead_of=None, n=2):
    """The places for the Services panel's "via X & Y" -> [str], [] when none (plan C15 item 6).

    The first n places the route's own spoke passes after leaving the town, in calling order,
    which is how a timetable describes a road ("via Godmanchester & Buckden"). The spoke's
    `stops` end at its destination, so the destination itself and the town are left out.
    """
    key = route
    if lead_of and not any(on_spoke(e, route) for e in externals):
        key = lead_of.get(route, route)
    for e in sorted(externals, key=lambda e: e["route"] != key):
        if not on_spoke(e, key):
            continue
        places, seen, tk = [], {_place_key(town), _place_key(e["label"])}, f" {_place_key(town)} "
        for p in e.get("stops") or []:
            # nor the town by part of its name: "via Sunbury" on Sunbury-on-Thames' sheet, "via
            # Bridstow" on Wilton and Bridstow's
            if p and "<" not in p and _place_key(p) not in seen and f" {_place_key(p)} " not in tk:
                seen.add(_place_key(p))
                places.append(p)
        if places:
            return places[:n]
    return []


_ARIAL = None
SUB_SIZE_MM = 2.8        # services_panel.js's subtitle size on a drafted sheet
SUB_BUDGET_MM = 72       # what a drafted panel's single column gives a subtitle at that size


def text_mm(text, size):
    """Arial width in mm, from the engine's own baked metrics (font_metrics.js REGULAR)."""
    global _ARIAL
    if _ARIAL is None:
        src = open(os.path.join(HERE, "font_metrics.js"), encoding="utf-8").read()
        _ARIAL = json.loads(re.search(r"const REGULAR = (\{.*?\});", src).group(1))
    return sum(_ARIAL.get(ch, 0.556) for ch in str(text)) * size


def family_note(lead, members, days_of):
    """The words for the numbers merged onto `lead`'s line: "ZIP3 runs the same way".

    The row opens with the LEAD'S days, so a member that runs on others must say so (engine
    1.2.7): Ramsey's 301 is Mon-Fri and its 301S runs on Saturday, and "Mon-Fri · 301S & 301V &
    301X run the same way" told a reader that no bus goes to St Ives on a Saturday."""
    names = sorted(members)
    other = {m: days_of[m] for m in names if days_of.get(m) and days_of[m] != days_of.get(lead)}

    def joined(ms):
        return " & ".join(x for x in (", ".join(ms[:-1]), ms[-1]) if x)
    if other:
        # Grouped by days, the lead's own first (engine 1.2.11). "301S (Tue, Wed, Thu, Sat), 301V
        # & 301X (Tue, Wed, Thu, Sat)" said one day list twice and read as if the Mon-Fri 301V ran
        # on 301X's days; "301V; 301S & 301X (Tue, Wed, Thu, Sat)" says each once.
        groups = {}
        for m in names:
            if m in other:
                groups.setdefault(other[m], []).append(m)
        same = [m for m in names if m not in other]
        parts = ([joined(same)] if same else []) + [f"{joined(ms)} ({d})" for d, ms in groups.items()]
        return "also " + "; ".join(parts)
    return f"{joined(names)} {'runs' if len(names) == 1 else 'run'} the same way"


def panel_subtitle(days, places, phrase, also=""):
    """internalDesc's second line, "Mon–Sat · via X & Y · daytime only", in the hand maps' form,
    and no longer than its column (SUB_BUDGET_MM). The panel shrinks a long subtitle only to the
    2.4 mm print floor, and Huntingdon's 9 ran 3.5 mm off the page at three parts, so the second
    place goes first, then the via; the frequency phrase stays (rule 3: a limited line says why).
    `also` ("ZIP3 runs the same way", plan C16 item 10) stays too: it is the only place on the
    sheet a merged variant's number appears."""
    for n in range(len(places or []), -1, -1):
        via = ("via " + " & ".join(places[:n])) if n else ""
        text = " · ".join(x for x in (days, via, phrase, also) if x)
        if n == 0 or text_mm(text, SUB_SIZE_MM) <= SUB_BUDGET_MM:
            return text
    return text


def panel_days(fact):
    """A service's days as the Services panel prints them: its own, or "until 18 December 2026" when
    the bus data lists too little of it to tell its days (gtfs_query.py days_until, SC-09)."""
    u = str(fact.get("daysUntil") or "")
    if not u:
        return fact.get("days", "")
    d = datetime.strptime(u, "%Y%m%d")
    return f"until {d.day} {d.strftime('%B')} {d.year}"


def horizon_services(doc):
    """S1's services with the weeksActive floor lifted where the feed's horizon, not the bus, set it.

    derive_frequency.js calls a line active in fewer than 6 of the 12 sampled weeks "certain dates
    only". A line whose registration in the feed ends (or begins) inside those weeks is short of
    weeks for that reason alone: on the C15 proving sample Lower Shiplake's 28, every 30 minutes
    daily but registered only to 24 December, was printed "certain dates only". A line active in
    every week its registration overlaps, one allowed for a holiday, is tiered by its headways
    instead. -> (doc with weeksActive None on those lines, [lines lifted]).
    """
    basis = doc.get("frequencyBasis") or {}
    try:
        w0 = date.fromisoformat(basis["from"])
        n = int(basis.get("weeksSampled") or 12)
    except (KeyError, TypeError, ValueError):
        return doc, []
    lifted = []
    svcs = doc.get("services") or []
    # gtfs_query.py writes a list of {"route": ...}; a dict keyed by route is read the same way
    pairs = svcs.items() if isinstance(svcs, dict) else [(x.get("route"), x) for x in svcs if isinstance(x, dict)]
    for line, svc in pairs:
        wks = svc.get("weeksActive") if isinstance(svc, dict) else None
        if wks is None or wks >= 6:
            continue
        try:
            vf = datetime.strptime(svc.get("validFrom") or "19000101", "%Y%m%d").date()
            vt = datetime.strptime(svc.get("validTo") or "29991231", "%Y%m%d").date()
        except ValueError:
            continue
        registered = sum(1 for k in range(n)
                         if w0 + timedelta(days=7 * k) <= vt and w0 + timedelta(days=7 * k + 6) >= vf)
        if registered < n and registered >= 2 and wks >= registered - 1:
            svc["weeksActive"] = None
            lifted.append(line)
    return doc, lifted


def frequency_tiers(s3, s1_services):
    """frequency + design.frequencyTiers + each limited lane's phrase, from S1 (plan C15 item 5).

    By the place engine's derive_frequency.js, the rule the hand estate was tiered by
    (Development Docs/frequency-tier-model_2026-08-17.md in buses-data), so a drafted town's
    lines weigh what a hand town's would. -> dict, or None when not one lane could be tiered.
    """
    tool = os.path.normpath(os.path.join(HERE, "..", "..", "make-place-bus-leaflet", "assets",
                                         "derive_frequency.js"))
    doc, lifted = horizon_services(json.load(open(s1_services, encoding="utf-8")))
    for line in lifted:
        print(f"  frequency: {line} runs every week the feed registers it, so it is tiered by its headways")
    fd, tmp = tempfile.mkstemp(suffix=".json", prefix="services-")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(doc, fh)
    try:
        p = subprocess.run(["node", tool, "--dir", s3, "--services", tmp, "--json"],
                           capture_output=True, text=True, encoding="utf-8")
    finally:
        os.remove(tmp)
    if p.returncode:
        print(f"  frequency tiers: none ({(p.stderr or p.stdout).strip().splitlines()[-1:]})")
        return None
    return json.loads(p.stdout)


def feed_lacks_notes(entries, town, booked=()):
    """mapNotes listing the buses the feed lacks that buses-data's register knows (plan C15 item 4),
    then the dial-a-rides it does carry and the routes it lists only until a date the census left
    them off for (`booked`: on_demand.note_lines, then ending_lines).

    `entries` are the town's rows of busmaps' towns/feed-lacks.json, each carrying the
    register's `sheetLine`, the sentence written for printing. One searched note (no x or y:
    note_place.js finds it clear ground), its lines as `then` paragraphs.
    """
    lines = [e["line"] for e in entries or [] if isinstance(e, dict) and e.get("line")] + list(booked)
    if not lines:
        return []
    return [{"text": f"Also serving {town}, not on this map:", "size": 2.6, "color": "#333", "w": 70,
             "then": [{"text": ln, "size": 2.4, "color": "#555"} for ln in lines]}]


def ending_lines(ending):
    """The "Also serving" lines for the routes the services census left off because the bus data
    lists them only until a date inside its window (engine 1.2.12, buses-data plan item 15).

    `ending` is services_census.run()'s report["ending"]. A line says what the data says, never
    that the bus is withdrawn: a registration that gets renewed comes back with the next feed.
    """
    by = {}
    for e in ending or ():
        by.setdefault((e.get("operators") or "", str(e.get("validTo") or "")), []).append(str(e["route"]))
    out = []
    for (ops, vt), routes in by.items():
        try:
            d = datetime.strptime(vt, "%Y%m%d")
            when = f"{d.day} {d:%B %Y}"
        except ValueError:
            when = vt
        # one line per operator and date, as the dial-a-rides are (Hoylake's five school buses)
        names = routes[0] if len(routes) == 1 else ", ".join(routes[:-1]) + " and " + routes[-1]
        it = "it" if len(routes) == 1 else "them"
        out.append(f"{names}{f' ({ops})' if ops else ''}: the bus data lists {it} only until {when}")
    return out


def lane_neighbours(paths, lanes, share=0.05):
    """{lane: set(lane)}: the lines each one shares roads with, for the colour register.

    Two lines are neighbours when either has at least `share` of its matched path's cells
    (path_cells, the measure the variant merge reads) on the other's.
    """
    cells = path_cells(paths)
    out = {r: set() for r in lanes}
    for i, a in enumerate(lanes):
        for b in lanes[i + 1:]:
            ca, cb = cells.get(a) or set(), cells.get(b) or set()
            if not ca or not cb:
                continue
            inter = len(ca & cb)
            if inter and (inter / len(ca) >= share or inter / len(cb) >= share):
                out[a].add(b)
                out[b].add(a)
    return out


WATER_TYPES = {"river", "canal", "water", "lake", "stream"}

DENSIFY_M = 40


def densify(seg, step_m=DENSIFY_M):
    """A polyline with a vertex at least every step_m metres -> [[lat, lon]] (plan C15 item 1).

    The internal sheet's projection is not linear -- it compresses the ground outside the town's
    core (internalRoads.focus) -- and a line is drawn as straight chords between its PROJECTED
    vertices. OpenStreetMap draws parallel tracks as separate ways with vertices in different
    places, so one track bent with the compression where its neighbour cut the corner: the East
    Coast Main Line's tracks, never more than 9 m apart on the ground, were drawn about 5 mm apart
    north of Huntingdon station, beyond what railMerge (1.5 mm) joins. With a vertex every 40 m
    every track follows the same curve, and the chequer railway merges them into one line.
    """
    out = []
    for a, b in zip(seg, seg[1:]):
        out.append(a)
        n = int(km_between(a[0], a[1], b[0], b[1]) * 1000 // step_m)
        out.extend([[a[0] + (b[0] - a[0]) * i / (n + 1), a[1] + (b[1] - a[1]) * i / (n + 1)]
                    for i in range(1, n + 1)])
    return out + seg[-1:]


# ------------------------------------------------------- journey time, per spoke
MAX_KMH = 65             # crow-fly; no bus in the estate averages more between stops


def _secs(hms):
    try:
        h, m, s = str(hms).split(":")
        return int(h) * 3600 + int(m) * 60 + int(s)
    except (ValueError, AttributeError):
        return None


def box_minutes(legs, timer):
    """One box's time from its legs [(route, from, to)] -> (minutes or None, [(route, why)]).

    The fastest leg, and only when EVERY leg was timed. A box badges every bus that goes
    to its place, and its time reads as the time to get there; if one bus could not be
    timed it may be the fast road, and the fastest of the rest is then a real journey
    printed as an answer it is not. In the run after one box per destination (buses-data
    plan, 2026-11-29) that was 15 of 33 shared boxes, Yatton's "Bristol ~85 min" being
    the X10 via Portishead beside a B1 via Nailsea that could not be timed and is
    probably faster. A missing time is a gap the reader can see; that one is not, so
    the box goes without and every untimed bus is named in DRAFT-REVIEW.md item 12."""
    times, whys = [], []
    for r, frm, to in legs:
        mins, why = timer(r, frm, to)
        if mins is None:
            whys.append((r, why))
        else:
            times.append(mins)
    return (min(times) if times and not whys else None), whys


def arm_minutes(cur, route, from_stop, to_stop, ll, namer=None, sample=300):
    """Median scheduled minutes for the journey a spoke DRAWS -> (minutes, why_not).

    From `from_stop`, where the drawn arm leaves the town, to `to_stop`, the arm's
    terminus -- or, on a trip that does not call at that exact stop, to its first call
    in the terminus's NaPTAN locality. Both stops are the spoke's own, so the time
    cannot come from another arm of the route.

    WHY NOT gtfs_duration.py --fill, which this replaces in the unattended path only.
    That tool is handed a route number and a destination NAME, times from the last
    stop of the town's ATCO block on each trip, and falls back to whichever terminus
    most trips reach. In the Phase 1 trial (buses-data, 2026-11-28) that put a time
    from a different journey on six spokes: Chard's 99 to Taunton "~12 min" beside
    the 30's 50, Rudloe's coach to Westminster "~23 min", Perranarworthal's Truro "~2"
    and "~3", Chudleigh Knighton's Newton Abbot "~1", Ferndown's Hightown "~4" after
    four villages. A drafter that knows which two stops it drew does not need to ask
    by name. A time implying more than MAX_KMH crow-fly is refused as well, because a
    number a reader acts on is better absent than wrong.
    """
    route_ids = [r[0] for r in cur.execute(
        "SELECT route_id FROM routes WHERE route_short_name=?", (route,))]
    if not route_ids:
        return None, "the route is not in the feed"
    ph = ",".join("?" * len(route_ids))
    tids = [r[0] for r in cur.execute(
        "SELECT DISTINCT t.trip_id FROM trips t JOIN stop_times st ON st.trip_id=t.trip_id "
        "WHERE t.route_id IN (%s) AND st.stop_id=? LIMIT ?" % ph,
        route_ids + [from_stop, sample])]
    to_loc = namer.locality(to_stop)[0] if namer else None
    durs = []
    for tid in tids:
        rows = cur.execute(
            "SELECT stop_id, departure_time, arrival_time FROM stop_times WHERE trip_id=? "
            "ORDER BY CAST(stop_sequence AS INT)", (tid,)).fetchall()
        i = j = None
        for k, (sid, _d, _a) in enumerate(rows):
            if sid == from_stop:
                i, j = k, None                  # the LAST departure before the arrival
            elif i is not None and j is None and sid == to_stop:
                j = k
        if i is not None and j is None and to_loc:
            j = next((k for k in range(i + 1, len(rows))
                      if namer.locality(rows[k][0])[0] == to_loc), None)
        if i is None or j is None:
            continue
        t0 = _secs(rows[i][1] or rows[i][2])
        t1 = _secs(rows[j][2] or rows[j][1])
        if t0 is not None and t1 is not None and t1 >= t0:
            durs.append((t1 - t0) / 60)
    # ONE TRIP IS A TIME (engine 1.2.7). Three were asked for until then, and 84 of the 238 boxes
    # on the proving sheets had no time, nearly all for that: a village bus runs once or twice,
    # and one untimed bus leaves its whole box without (box_minutes). The stops are the spoke's
    # own, so a single trip is still the journey drawn, and MAX_KMH still refuses a bad one.
    if not durs:
        return None, "no trip runs from the drawn stop to the drawn terminus"
    mins = round(statistics.median(durs))
    km = km_between(ll[from_stop][0], ll[from_stop][1], ll[to_stop][0], ll[to_stop][1])
    if mins < 1 or km / (mins / 60) > MAX_KMH:
        return None, (f"{mins} min for {km:.1f} km crow-fly is faster than {MAX_KMH} km/h, "
                      f"so it is not this journey")
    return mins, None


# ------------------------------------------------------------------ Overpass
# OA-339: this used to write {"elements": []} to `dest` when two tries failed,
# which on disk is a town with no landmarks or no river. A failed pull is now a
# failed stage, and `dest` is written only with a real answer.
def overpass(query, dest):
    try:
        d = overpass_fetch.fetch(query, timeout=90, label=os.path.basename(dest))
    except overpass_fetch.OverpassUnreachable as exc:
        raise SystemExit(f"{exc}\n{dest} was NOT written: an unanswered question is not "
                         f"an empty answer. Re-run when Overpass is answering.")
    except RuntimeError as exc:
        # osm_local's refusals (LocalQueryUnsupported, LocalIndexError) and an offline
        # build's refused request (OfflineRefused): each stops the build, never a fallback.
        raise SystemExit(f"{type(exc).__name__}: {exc}\n{dest} was NOT written.")
    json.dump(d, open(dest, "w", encoding="utf-8"), ensure_ascii=False)
    return d


def pois_query(bbox):
    box = f'{bbox["s"]},{bbox["w"]},{bbox["n"]},{bbox["e"]}'
    return f"""[out:json][timeout:90];
(
  node["highway"="bus_stop"]({box});
  node["amenity"~"^(pharmacy|doctors|hospital|library|school|museum|community_centre|theatre|arts_centre|cinema|college|university|post_office|townhall)$"]({box});
  way["amenity"~"^(pharmacy|doctors|hospital|library|school|museum|community_centre|theatre|arts_centre|cinema|college|university|post_office|townhall)$"]({box});
  node["shop"="supermarket"]({box});
  way["shop"="supermarket"]({box});
  node["leisure"~"^(sports_centre|fitness_centre|park|recreation_ground)$"]({box});
  way["leisure"~"^(sports_centre|fitness_centre|park|recreation_ground)$"]({box});
  node["railway"~"^(station|halt)$"]({box});
  way["railway"~"^(station|halt)$"]({box});
  node["amenity"="pub"]({box});
  way["amenity"="pub"]({box});
  node["landuse"="allotments"]({box});
  way["landuse"="allotments"]({box});
  node["tourism"="museum"]({box});
  way["tourism"="museum"]({box});
  node["landuse"="industrial"]({box});
  way["landuse"="industrial"]({box});
)
;
out center tags;"""


GENERIC_FEATURE_LABELS = {"Railway", "River", "Canal", "A-road"}


def distinct_feature_keys(features):
    """One key per feature, and a railway's names each on their own line -> list.

    bootstrap_town.py keys every railway `railway` and every river `river`, so a
    town with two named lines drafted two features under one key. The geometry
    file then held only the second, and gen_internal.js's auto label pass, which
    files each position under the key, printed BOTH names at the second one's spot:
    "Halton Curve" over "Railway" at Frodsham, and the same garble at Nutfield,
    South Nutfield and Royal Wootton Bassett (buses-data plan, third sample, 30
    November 2026).

    A railway's query draws every running line in the box whatever its name, so
    with more than one railway the first keeps that job under the plain key and no
    label, and each NAMED railway becomes a feature of its own whose geometry is
    that name's ways only (`nameOnly`), so its label sits on its own line. A
    generic "Railway" (a way with no name) names nothing the chequer does not
    already say, and is dropped as a label when a real name exists. Any other
    repeated key (two rivers) is re-keyed, since those queries already filter by
    name. With one feature of each key nothing changes.
    """
    rails = [f for f in features if f.get("type") == "railway"]
    out, seen = [], set()
    if len(rails) > 1:
        named = [f for f in rails if f.get("label") not in GENERIC_FEATURE_LABELS]
        lead = dict(rails[0], key="railway", label="")
        out.append(lead)
        seen.add("railway")
        for i, f in enumerate(named, start=2):
            out.append(dict(f, key=f"railway_{i}", nameOnly=True))
            seen.add(f"railway_{i}")
    for f in features:
        if f.get("type") == "railway" and len(rails) > 1:
            continue
        k, n = f["key"], 2
        while k in seen:
            k, n = f"{f['key']}_{n}", n + 1
        seen.add(k)
        out.append(dict(f, key=k) if k != f["key"] else f)
    # keep the drafter's order: the railways where the first one stood
    if len(rails) > 1:
        at = features.index(rails[0])
        rail_out = [f for f in out if f.get("type") == "railway"]
        rest = [f for f in out if f.get("type") != "railway"]
        before = sum(1 for f in features[:at] if f.get("type") != "railway")
        out = rest[:before] + rail_out + rest[before:]
    return out


def feature_box(bbox, roads_geo):
    """The box the linear features are asked for in: the POI box joined with the road box that
    pull_roads.js stored in roads_geo.json (`bbox`: [s, w, n, e]), so a main road, river or railway
    reaches as far as the streets drawn beside it. March's A141 stopped 500 m short of Peas Hill
    Roundabout on busmaps' 4 December 2026 sheet because it lay in the margin between the two.
    No readable road box -> the POI box, as before."""
    try:
        with open(roads_geo, encoding="utf-8") as fh:
            rb = json.load(fh).get("bbox")
    except (OSError, ValueError, AttributeError):
        return dict(bbox)
    if not (isinstance(rb, list) and len(rb) == 4):
        return dict(bbox)
    return {"s": min(bbox["s"], rb[0]), "w": min(bbox["w"], rb[1]),
            "n": max(bbox["n"], rb[2]), "e": max(bbox["e"], rb[3])}


def feature_query(bbox, feat):
    box = f'{bbox["s"]},{bbox["w"]},{bbox["n"]},{bbox["e"]}'
    t, lab = feat["type"], feat["label"]
    if t == "river":
        sel = f'way["waterway"="river"]["name"="{lab}"]({box})'
    elif t == "canal":
        sel = f'way["waterway"="canal"]["name"="{lab}"]({box})'
    elif t == "railway":
        # Running lines only: a way tagged service=* is a siding, yard, spur or
        # crossover, and each drew on its own as a loose stub beside the line
        # (Ely Co-op v1.29, south of the station). Peter ruled 2026-09-29 to skip
        # them everywhere; a map that needs one to steer by names it by OSM way
        # id in the feature's `keepWays` (buses-data OA-520).
        # A feature carrying `nameOnly` is one line's NAME, drawn over the ink
        # every running line already has: see distinct_feature_keys().
        named = f'["name"="{lab}"]' if feat.get("nameOnly") else ""
        sel = f'way["railway"="rail"][!"service"]{named}({box})'
        keep = [int(i) for i in feat.get("keepWays") or []]
        if keep:
            sel += f';way(id:{",".join(str(i) for i in keep)})'
    else:
        sel = f'way["highway"~"^(trunk|primary)$"]["ref"="{lab}"]({box})'
    return f"[out:json][timeout:60];({sel};);out geom;"


# ---------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("town")
    ap.add_argument("--region", default="Cambridgeshire")
    ap.add_argument("--centre", help="LAT,LON: draw round this point, unchecked (a person's choice)")
    ap.add_argument("--ons", help="LAT,LON: the place's ONS built-up-area centroid, checked against "
                                  "its name before anything is built (centre_check.py); a place "
                                  "the check refuses exits 1 with nothing written")
    ap.add_argument("--district", default=None,
                    help="with --ons: the place's district as the ONS index spells it (several "
                         "joined by ' / '); defaults to --region, which is how the trial drivers "
                         "passed it")
    ap.add_argument("--radius-km", type=float, default=1.6)
    ap.add_argument("--expiring-days", type=int, default=28,
                    help="A5: drop a service whose GTFS registration ends within this many "
                         "days of the build. Negative turns the rule off. See "
                         "bootstrap_town.py's drop_undrawable().")
    ap.add_argument("--serve-km", type=float, default=None,
                    help="a service must call at a stop within this many km of the centre to be "
                         "this town's; one that only grazes the rim of the circle goes to "
                         "notOnLeaflet[]. Default three quarters of --radius-km. See "
                         "bootstrap_town.py's drop_undrawable().")
    ap.add_argument("--max-edge-km", type=float, default=2.5,
                    help="town-edge cap for the drawn buffer stops (derive_intown)")
    ap.add_argument("--buses-root", default=None)
    ap.add_argument("--naptan", default=None,
                    help="NaPTAN stop register; defaults to "
                         "<buses-root>/_gtfs/naptan.sqlite. It is what makes place "
                         "names authoritative rather than guessed from coordinates.")
    ap.add_argument("--db", default=None,
                   help="this region's sqlite. NO DEFAULT - every region is treated the same (see _gtfs/regions.json); $GTFS_DB also works.")
    ap.add_argument("--osm-db", default=None,
                    help="a local OSM index (osm_index.py); every OpenStreetMap question is answered "
                         "from it by osm_local.py instead of Overpass, in the same queries")
    ap.add_argument("--offline", action="store_true",
                    help="reach no host at all (buses-data plan T3a): needs --osm-db and the ONS "
                         "index (--ipn), and any request that still tries the network fails the build")
    ap.add_argument("--ipn", default=None,
                    help="the ONS Index of Place Names CSV, which names a stop NaPTAN does not know; "
                         "defaults to ipn.csv beside the NaPTAN register")
    ap.add_argument("--colours", default=None,
                    help="the colour register (busmaps state/colours.json): this town's entry, keyed by "
                         "--page-name, gives each route the colour it had; the town's new entry is written "
                         "to the S3 run as colours.json (plan C15 item 2). Absent => an empty register")
    ap.add_argument("--feed-lacks", default=None,
                    help="busmaps towns/feed-lacks.json: the buses the feed lacks that buses-data's "
                         "service-facts register knows, keyed by --page-name; printed as a map note")
    ap.add_argument("--centres", default=None,
                    help="with --ons: busmaps towns/centres-by-hand.csv, the towns whose centre a person "
                         "chose, keyed by --page-name; such a town is drawn round that point")
    ap.add_argument("--page-name", default=None,
                    help="the place's catalogue name, bracketed district included, from which the "
                         "public page address on the sheet is made (public_page); defaults to the town")
    a = ap.parse_args()
    a.buses_root = cli.resolve_buses(a.buses_root)
    a.naptan = a.naptan or os.path.join(a.buses_root, "_gtfs", "naptan.sqlite")
    a.ipn = a.ipn or os.path.join(os.path.dirname(a.naptan), "ipn.csv")
    if a.offline:
        for flag, path in (("--osm-db", a.osm_db), ("--naptan", a.naptan), ("--ipn", a.ipn)):
            if not path or not os.path.isfile(path):
                raise SystemExit(f"--offline: {flag} {path!r} is not a file, and an offline build "
                                 f"has nowhere else to ask")
        overpass_fetch.forbid_network()
    if a.osm_db:
        overpass_fetch.use_local(a.osm_db)
        print(f"OpenStreetMap from the local index {a.osm_db} (data of "
              f"{overpass_fetch.main_host_base()}){'; offline' if a.offline else ''}")
    # No default region: resolve --db / $GTFS_DB, or fail listing the built regions.
    a.db = gtfs_regions.resolve_db(a.db)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

    # ---- the centre, checked before anything is written (buses-data plan, stage B)
    centre_note = None
    if a.ons:
        if a.centre:
            raise SystemExit("--ons and --centre: give the ONS point to be checked, or a chosen "
                             "centre, not both")
        a.centre, answer = checked_centre(a.town, a.ons, a.district or a.region, a.naptan, a.ipn, a.db,
                                          a.centres, a.page_name, a.osm_db)
        centre_note = f"Centre: **{answer['source']}** -- {answer['why']}."
        print(centre_note)

    town_dir = os.path.join(a.buses_root, "Areas", a.town)
    py = sys.executable
    namer = PlaceNamer(a.naptan, ipn_csv=a.ipn)

    # ---- scaffold: init + S1 + bootstrap draft + town_prefixes registration
    scaffold = [py, os.path.join(HERE, "scaffold_town.py"), a.town,
                "--region", a.region, "--radius-km", str(a.radius_km),
                "--buses-root", os.path.join(a.buses_root, "Areas"), "--db", a.db,
                "--expiring-days", str(a.expiring_days)]
    if a.centre:
        scaffold += ["--centre", a.centre]
    if a.ons and answer.get("stop"):
        scaffold += ["--anchor", answer["stop"]]     # the stop the centre was chosen for, not a neighbour's busier one
    if a.serve_km is not None:
        scaffold += ["--serve-km", str(a.serve_km)]
    if a.osm_db:
        scaffold += ["--osm-db", a.osm_db]
    if a.offline:
        scaffold += ["--offline"]
    out = run(scaffold)
    print(out)
    m = re.search(r"^S1 dir: (.+)$", out, re.M)
    if not m:
        raise SystemExit("could not find S1 dir in scaffold_town.py output")
    s1 = m.group(1).strip()
    draft = json.load(open(os.path.join(s1, "routes.draft.json"), encoding="utf-8"))
    prefix = draft["atcoPrefix"]
    # Every ATCO block bootstrap drafted services from (see gtfs_full_chains); the
    # first stays `atcoPrefix`, which is what the generator reads for road labels.
    prefixes = tuple(draft.pop("_atcoPrefixes", None) or [prefix])

    # ---- S1: GTFS-only verified-services.json (no bustimes/operator cross-check)
    # A5: bootstrap's drops travel in routes.draft.json and land in the S1 record's
    # notOnLeaflet[], so the S1 record and the config agree about what is drawn.
    left_off = draft.pop("_droppedServices", [])
    routes = build_verified_services(os.path.join(s1, "gtfs-services.json"),
                                     os.path.join(s1, "verified-services.json"), left_off)
    # THE CENSUS AND THE DESTINATIONS ARE TAKEN BEFORE S1 IS COMMITTED (16 December 2026), so
    # that the S1 record of a town refused at any later step says where its buses go. The
    # census itself is explained where it refuses, below. A route it finds LOST is not in
    # `routes`, yet the town's page lists it, so its chain is taken too; no sheet can draw it,
    # because a lost route refuses the build.
    near = draft.get("_near")
    census_code, census_lines, lost, ending = 0, [], [], []
    if routes and near:
        census_code, census, census_lines = services_census.run(a.db, s1, centre=(near[0], near[1]),
                                                                expiring_days=a.expiring_days)
        lost = [r for r in (census or {}).get("lost", []) if r not in routes]
        # An ENDING route (services_census.py) is left off and named in the map's note, below.
        ending = (census or {}).get("ending", [])
    town_stops = stops_within(a.db, *near) if near else ()
    chains, s1_outputs = {}, "verified-services.json,routes.draft.json,gtfs-services.json,bootstrap-report.md"
    if routes:
        chains = gtfs_full_chains(a.db, list(routes) + lost, prefixes, town_stops)
        # Never a reason to lose a drawing: the sheets read nothing here.
        try:
            ll, _nm = gtfs_coords(a.db, sorted({x for c in chains.values() for x in c["all"]} | {draft["anchor"]}))
            dest = route_destinations(list(routes) + lost, chains, ll, prefixes, draft["anchor"], namer, a.town,
                                      town_stops)
            with open(os.path.join(s1, "destinations.json"), "w", encoding="utf-8") as fh:
                json.dump(dest, fh, indent=1, ensure_ascii=False)
            s1_outputs += ",destinations.json"
            print(f"destinations: {sum(1 for w in dest['where'].values() if w)} of "
                  f"{len(routes) + len(lost)} route(s) say where they go")
        except Exception as exc:
            print(f"WARNING: no destinations recorded ({type(exc).__name__}: {exc})")
    for r in lost:
        chains.pop(r, None)

    node("stage.js", "commit", "S1", s1,
         "--outputs", s1_outputs,
         "--note", "Tier-2 auto-draft (item 8): GTFS-only, not cross-checked vs bustimes/operator",
         cwd=town_dir)

    # ---- S1's two refusals, before anything is drawn (buses-data plan, T4, 30 Nov 2026).
    # NO SERVICES LEFT is a refusal, not a crash: Castleside lost every route to the
    # expiry rule, and pull_roads.js then died on an empty route list.
    if not routes:
        refuse_at_s1(town_dir, a.town, "no services left to draw",
                     ["S1 kept no service for this town; every route it found is in "
                      "`notOnLeaflet[]` of the S1 record, each with its reason."])
    # THE SERVICES CENSUS: every live route calling within 1 km of the centre must be in
    # S1's services, or written off by a person. It reads the feed, not the sheet, which
    # is why it catches what T6 cannot: all four of T4's false pairs were sheets drawn
    # right from the wrong list. See services_census.py.
    if near:
        for ln in census_lines:
            print(ln)
        if census_code == 1:
            refuse_at_s1(town_dir, a.town, "services census",
                         ["S1's services leave out a live route that calls within "
                          f"{services_census.CENSUS_KM:g} km of the centre:"]
                         + [ln.strip() for ln in census_lines if ln.strip().startswith("LOST")])
        if census_code == 2:
            raise SystemExit("services census could not be taken:\n" + "\n".join(census_lines))
    # ONE NUMBER, TWO BUSES (engine 1.2.16): S1 grouped the feed by number, so the services can no
    # longer say it, and everything below draws one line for both. See same_number.py.
    twins = two_buses(a.db, routes, prefixes, town_stops, namer)
    if twins:
        refuse_at_s1(town_dir, a.town, "one number, two buses", twins)

    # ---- S2: geometry
    s2 = node("stage.js", "new", "S2", cwd=town_dir)
    print("S2 dir:", s2)

    def write_chains(first=None):
        """routes_full_atco.json, with the direction to draw at the head of each route's list."""
        doc = {}
        for r, c in chains.items():
            i = (first or {}).get(r, 0)
            dirs = [c["directions"][i], *c["directions"][:i], *c["directions"][i + 1:]] if i else c["directions"]
            doc[r] = {**{k: v for k, v in c.items() if k != "reach"}, "directions": dirs, "canonical": dirs}
        with open(os.path.join(s2, "routes_full_atco.json"), "w", encoding="utf-8") as fh:
            json.dump(doc, fh, ensure_ascii=False)
    write_chains()
    all_atco = sorted(set(x for r in chains.values() for x in r["all"]))
    # The anchor too, whether or not a kept chain calls at it: Greatham's anchor sat
    # outside the block its chains were scoped to, had no coordinates, and S3 died on
    # a KeyError (Phase 1 trial, 2026-11-28).
    ll, nm = gtfs_coords(a.db, sorted(set(all_atco) | {draft["anchor"]}))
    json.dump(ll, open(os.path.join(s2, "atco2ll.json"), "w", encoding="utf-8"), ensure_ascii=False)
    json.dump(nm, open(os.path.join(s2, "atco2name.json"), "w", encoding="utf-8"), ensure_ascii=False)
    missing_coords = [x for x in all_atco if x not in ll]
    if missing_coords:
        print(f"WARNING: {len(missing_coords)}/{len(all_atco)} stops have no GTFS lat/lon")

    reach_km = town_reach_km(a.radius_km, a.serve_km)
    # coreRadiusKm (plan T3): every stop within the town's reach is in town, whatever its
    # ATCO block; the prefix stays as well, so this only adds stops.
    # coreMaxKm (the fifth sample, 1 December): a stop in the anchor's ATCO block is in
    # town only within the edge limit. A block is an authority's filing unit, and
    # Washford's, 3600SOA10, is West Somerset: stops 24 km away were "in town", so the
    # 28's two directions (Taunton to Bishops Lydeard, Minehead to Bishops Lydeard)
    # were clipped into one chain across a 25 km gap, the road match followed only the
    # first piece, and the 28, calling 90 m from the centre, was "not shown on this map".
    intown_cfg = {"prefix": prefix, "buf": 1, "anchor": draft["anchor"], "maxEdgeKm": a.max_edge_km,
                  "coreRadiusKm": reach_km, "coreMaxKm": a.max_edge_km}
    # derive_intown.js takes one prefix; the town's other blocks reach it as extraCore,
    # limited to the drafting radius so a block that also covers a neighbour does not
    # make the neighbour "in town".
    if len(prefixes) > 1 and draft["anchor"] in ll:
        alat, alon = ll[draft["anchor"]]
        extra = [x for x in all_atco if x in ll and x.startswith(prefixes[1:])
                 and km_between(alat, alon, ll[x][0], ll[x][1]) <= a.radius_km]
        if extra:
            intown_cfg["extraCore"] = extra
    json.dump(intown_cfg, open(os.path.join(s2, "intown_cfg.json"), "w", encoding="utf-8"), ensure_ascii=False)

    def derive_intown():
        node("derive_intown.js", os.path.join(s2, "routes_full_atco.json"), os.path.join(s2, "atco2ll.json"),
             os.path.join(s2, "intown_cfg.json"), os.path.join(s2, "routes_intown_atco.json"))
        shutil.copy(os.path.join(s2, "routes_intown_atco.json"), os.path.join(s2, "routes_atco.json"))
    derive_intown()

    if a.centre:
        clat, clon = [float(x) for x in a.centre.split(",")]
    else:
        clat, clon = ll.get(draft["anchor"], (None, None))
    if clat is None:
        raise SystemExit("no centre available for POI/feature bbox")
    pad = 0.02
    bbox = {"s": clat - pad, "n": clat + pad, "w": clon - pad * 1.4, "e": clon + pad * 1.4}
    overpass(pois_query(bbox), os.path.join(s2, "osm.json"))
    json.dump({"elements": []}, open(os.path.join(s2, "osm2.json"), "w", encoding="utf-8"))

    draft["features"] = distinct_feature_keys(draft.get("features", []))
    # THE CHEQUER RAILWAY (plan C15 item 1). Every committed map with a railway draws it, and it
    # is what switches on railStitch and railMerge (RAIL_CHEQUER in gen_internal.js), which join
    # a main line's parallel tracks into one line; without it a draft drew the July tie symbol,
    # which no committed map draws, and Huntingdon's East Coast Main Line split in two north of
    # the station on the first public sheet.
    for feat in draft["features"]:
        if feat.get("type") == "railway":
            feat["style"] = dict(feat.get("style") or {}, rail="chequer")
    # reachExtend for every route: without it (and with --max-edge-km's tight
    # default), pull_roads.js/match_routes.js never reach past the last in-town
    # stop, so every exit arrow stops at an interior junction instead of the frame
    # edge. Chatteris v1.1 shipped that way; v1.2 fixed it by hand.
    match_cfg = {"reachExtend": {r: {"start": 1, "end": 1} for r in routes}}
    json.dump(match_cfg, open(os.path.join(s2, "match_cfg.json"), "w", encoding="utf-8"), ensure_ascii=False)

    def trace_the_roads():
        # ---- the ROAD SKELETON: what internalRoads draws its lines along. Both of
        #      these are fully deterministic; skipping them (v1 of this script) is
        #      what cost the draft its road names, badges, arrows and north arrow.
        # Overpass fails transiently under repeated use (it 429s/times out, then works
        # on the next attempt). Unattended, a single blip would otherwise strand a
        # half-built town, so retry with a backoff before giving up.
        # The road box is asked for before anything is pulled, and a box too big to draw
        # from is refused (see roads_box_km2).
        q = [ln for ln in node("pull_roads.js", "--print-query", cwd=s2).splitlines()
             if ln.startswith("[out:json]")]
        if len(q) != 1:
            raise SystemExit("pull_roads.js --print-query printed no single query")
        box_km2, box_wide = roads_box_km2(q[0])
        if box_km2 > MAX_ROADS_BOX_KM2:
            refuse_at_s1(town_dir, a.town, "road box too big", [
                f"The roads the routes need span {box_wide}, {box_km2:,.0f} km2; a build refuses "
                f"more than {MAX_ROADS_BOX_KM2:,} km2.",
                "The box is the in-town stops plus each route's next stop beyond the town "
                "(match_cfg.json reachExtend); a coach or express whose next stop is a city far "
                "away stretches it. The stops that did it are in pull_roads.js's reachExtend lines."],
                stage="S2")
        if a.osm_db:
            # The same question pull_roads.js would send, asked of the local index; the
            # answer carries its query, and pull_roads.js refuses one for another box.
            print("pulling road graph (local OSM index)...")
            overpass(q[0], os.path.join(s2, "_roads_osm.json"))
            node("pull_roads.js", "--from-json", "_roads_osm.json", cwd=s2)
        else:
            print("pulling road graph (Overpass)...")
        for attempt in range(0 if a.osm_db else 4):
            if node("pull_roads.js", cwd=s2, check=(attempt == 3)) is not None and \
                    os.path.exists(os.path.join(s2, "roads_geo.json")):
                break
            print(f"  Overpass attempt {attempt + 1} failed; retrying...")
            time.sleep(15 * (attempt + 1))
        print("map-matching routes onto roads...")
        node("match_routes.js", cwd=s2)
    trace_the_roads()

    # A ONE-WAY LOOP IS DRAWN BY ITS WAY OUT (engine 1.2.7, 17 December 2026). match_routes.js
    # draws the first direction the feed lists, and for Ramsey's X31 that was the way in.
    # only_comes_in() says how one is told; the roads are traced again because the box reaches
    # one stop past the town along the direction drawn.
    anchor_ll = ll[draft["anchor"]]
    first, way_paths = ways_out(s2, chains, ll, anchor_ll, reach_km)
    if first:
        for r, i in first.items():
            print(f"  {r}: comes in by a road it does not go out by, so it is drawn by its way out, "
                  f"towards {chains[r]['directions'][i]['name']}")
        write_chains(first)
        derive_intown()
        trace_the_roads()

    # THE LINEAR FEATURES ARE ASKED FOR OVER THE GROUND THE STREETS COVER. They used to
    # be asked for over the POI box, 0.02 degrees round the centre, while the frame is
    # drawn from the road box, which the drawn stops and reachExtend set and which is
    # usually wider. A main road, river or railway in the margin between the two was cut
    # off where the streets beside it went on: March's A141 (engine 1.1 and 1.2, busmaps
    # 4 December 2026) stopped 500 m short of Peas Hill Roundabout, because the bypass
    # runs at longitude 0.0674-0.0678 and the POI box ended at 0.0678. The road box is
    # read back from roads_geo.json, so this follows whatever pull_roads.js asked for.
    fbox = feature_box(bbox, os.path.join(s2, "roads_geo.json"))
    # features_geo.json[key] = list of segments, each a list of [lat,lon] pairs
    # (drawFeature draws each segment as a polyline) -- NOT raw Overpass elements.
    features_geo = {}
    for feat in draft.get("features", []):
        d = overpass(feature_query(fbox, feat), os.path.join(s2, f"_feat_{feat['key']}.json"))
        features_geo[feat["key"]] = [densify([[p["lat"], p["lon"]] for p in el["geometry"]])
                                     for el in d.get("elements", []) if el.get("geometry")]
    # A feature the drafter picked that Overpass returns no ink for is the drafter's
    # mistake, not a fact about the town: Perranarworthal's was a river named "River",
    # which matches no way, and S4 then refused its label for having no line under it.
    # The draft retracts its own pick and says so in DRAFT-REVIEW.md.
    feature_notes = []
    for feat in list(draft.get("features", [])):
        if not features_geo.get(feat["key"]):
            draft["features"].remove(feat)
            features_geo.pop(feat["key"], None)
            feature_notes.append(f"{feat['type']} \"{feat['label']}\" was dropped: OpenStreetMap "
                                 f"returned no line for it inside the map's box")
    json.dump(features_geo, open(os.path.join(s2, "features_geo.json"), "w", encoding="utf-8"), ensure_ascii=False)

    # WHERE EACH ROUTE GOES, AND WHICH NUMBERS ARE ONE LINE, BEFORE THE GATE (engine 1.2.7). S3
    # draws a variant family as one line, but the gate counted every member: Ramsey's 301,
    # 301S, 301V and 301X were four lines in one street and stopped the town RED, for a sheet
    # that would have drawn one. The same test decides both, on the same matched paths.
    all_services = json.load(open(os.path.join(s1, "gtfs-services.json"), encoding="utf-8")).get("services", [])
    arms_of = {r: route_arms(ch, ll, prefixes, anchor_ll, namer, a.town) for r, ch in chains.items()}

    def families_now():
        paths = json.load(open(os.path.join(s2, "routes_paths.json"), encoding="utf-8"))
        return variant_families(all_services, paths, {r: family_spoke(x) for r, x in arms_of.items()})

    # THE FRAME THE GATE COUNTS (engine release 3): K5 and D5 over what the sheet shows.
    frame_file = os.path.join(s2, "_frame.json")
    json.dump(frame_config(draft, s2, ll, anchor_ll, features_geo, namer, a.town, a.page_name or a.town,
                           town_reach_km(a.radius_km, a.serve_km), prefixes),
              open(frame_file, "w", encoding="utf-8"), indent=1, ensure_ascii=False)

    # SHARED-ROAD FAMILIES (engine release 4, plan item 18): different routes that run
    # together inside the frame are drawn as one ribbon of touching lines in their own
    # colours, and the gate counts them as the sheet draws them. Found again after rung 0,
    # whose re-match changes the paths; the last answer is the one S3 draws.
    modes = route_modes(a.db, all_services)
    shared_now = {}

    def score():
        corridors = os.path.join(s2, "_variant_families.json")
        variants = families_now()[0]
        found = find_shared_families(s2, frame_file, draft.get("routeOrder", routes), variants, modes)
        shared_now.clear()
        shared_now.update(found)
        for g in found.get("families", []):
            print(f"  shared road ({SHARED_STYLE}): " + " + ".join(
                f"{u} ({found['inFrameMm'].get(u, 0)} mm in the frame)" for u in g))
        json.dump(corridors_with_shared(variants, found.get("families", [])),
                  open(corridors, "w", encoding="utf-8"))
        p = subprocess.run([shutil.which("node") or "node", os.path.join(HERE, "complexity_score.js"),
                            "--dir", s2, "--json", "--no-fail", "--apply", "--corridors", corridors,
                            "--frame", frame_file], capture_output=True, text=True, encoding="utf-8")
        try:
            return json.loads(p.stdout)
        except ValueError:
            return {"band": "UNKNOWN", "why": (p.stderr or p.stdout or "no output").strip()[-600:]}

    complexity = score()
    band = complexity.get("band", "UNKNOWN")
    print(f"complexity band: {band}")
    if band not in ("GREEN", "AMBER", "RED"):
        # A GATE THAT CANNOT SEE REFUSES (engine release 3). Until 1.2.9 an unscored town
        # was drawn as if it had passed; the first cut of the frame clip made every town
        # unscorable and the trial build drew all of them before anyone noticed.
        raise SystemExit("complexity gate could not score this town, so it is not drawn: "
                         + complexity.get("why", "no reason given"))

    # AMBER policy follows the skill's own rule (s2-geometry.md step 7): apply the
    # mechanical remedies and KEEP GOING -- "do not pause; an amber that interrupts
    # an ordinary town will get ignored". Only RED stops. Rung 0 (skipRoutes for a
    # service that barely touches the town) is the only rung curate_services.js
    # auto-applies; rungs 1+ are claims about the real world and stay human, so
    # they are reported in DRAFT-REVIEW.md instead of guessed at.
    curated = []
    if band == "AMBER":
        print("AMBER -- applying rung 0 (curate_services.js --apply), then re-scoring...")
        failed, left_off_0 = rung_0(s2)
        if left_off_0:
            node("match_routes.js", cwd=s2)              # rung 0 changed the geometry
        complexity = score()
        newband = complexity.get("band", "UNKNOWN")
        if newband not in ("GREEN", "AMBER", "RED"):
            raise SystemExit("complexity gate could not score this town after rung 0, so it is not drawn: "
                             + complexity.get("why", "no reason given"))
        curated.append((f"rung 0 FAILED and was not applied ({failed})" if failed else
                        f"rung 0 applied, leaving {', '.join(left_off_0)} off the map" if left_off_0 else
                        "rung 0 found nothing to leave off") + f"; band {band} -> {newband}")
        print(f"  after rung 0: {newband}")
        band = newband
    ladder = [f"rung {l.get('rung')}: {l.get('action')} -> predicted {l.get('band')}"
              for l in complexity.get("ladder", [])]

    node("stage.js", "commit", "S2", s2,
         "--outputs", "atco2ll.json,atco2name.json,osm.json,osm2.json,features_geo.json,"
                      "routes_full_atco.json,routes_intown_atco.json,routes_atco.json,"
                      "roads_geo.json,routes_paths.json,complexity.json,match_cfg.json",
         "--note", f"Tier-2 auto-draft: GTFS-only chains/coords, "
                   + (f"POIs/features/roads from the local OSM index (data of {overpass_fetch.main_host_base()}), "
                      if a.osm_db else "live Overpass POIs/features/roads, ")
                   + f"map-matched. Complexity: {band}."
                   + (" Remedies: " + "; ".join(curated) if curated else ""),
         cwd=town_dir)

    if band == "RED":
        review = os.path.join(town_dir, "DRAFT-REVIEW.md")
        rungs = "\n".join(f"- {r}" for r in ladder) or "- (no ladder offered)"
        open(review, "w", encoding="utf-8").write(
            f"# {a.town} -- Tier-2 auto-draft STOPPED (complexity RED)\n\n"
            f"The complexity gate came back **RED**: do not build the standard single sheet "
            f"without choosing a strategy first (`references/complexity-triage.md`). That is a "
            f"real per-town design decision -- which route families are genuinely one corridor, "
            f"whether to colour by corridor, or whether to decline the whole-town map and ship "
            f"place-centred leaflets instead -- and is not something this script should guess.\n\n"
            f"Metrics: `{json.dumps(complexity.get('metrics', {}))}`\n\n"
            f"Remedy ladder offered:\n{rungs}\n\n"
            f"S1 (GTFS-only services) and S2 (geometry, roads, complexity.json) are committed and "
            f"reusable -- pick a strategy, then continue manually from S3.\n")
        print(f"STOPPED (RED) -- see {review}")
        return

    # ---- S3: routes.json -- the CURRENT-standard config, not a v1 one
    print("naming places (NaPTAN localities; the nearest ONS place for a stop NaPTAN does not know)...")
    # S1's GTFS facts carry NO `key` field -- that is added later, by curation -- so
    # this genuinely is keyed on the route number. gtfs_query.py groups by number, so
    # this index can never meet a duplicate: a town whose one number is two operators'
    # different buses is refused after S1, by same_number.py. See OA-134.
    facts_by_route = index_guard.index_unique(
        json.load(open(os.path.join(s1, "gtfs-services.json"), encoding="utf-8")).get("services", []),
        key=lambda s: str(s["route"]),
        what="draft_town S1 gtfs-services.json")
    externals, termini, unnamed, through, end_choices = [], {}, [], [], []
    end_notes = []           # unstrand_ends(): a name not printed mid-map, and where it went
    paths = json.load(open(os.path.join(s2, "routes_paths.json"), encoding="utf-8"))
    for r in draft.get("routeOrder", routes):
        ch = chains.get(r)
        if not ch:
            continue
        arms, inward = arms_of[r]
        for arm in inward:
            end_choices.append(f"**{r}** only comes IN from {arm['label']}: no journey in the feed runs "
                               f"there from the town, so no spoke or arrow goes to it")
        if arms:
            sp = arms[0]
            svc = facts_by_route.get(r, {})
            for arm in arms:
                externals.append({"route": r, "label": arm["label"], "days": svc.get("days", ""),
                                  "bearing": arm["bearing"], "side": "up", "stops": arm["stops"],
                                  "_from": arm["fromStop"], "_to": arm["toStop"],
                                  "_own": arm.get("endOwn"), "_called": arm.get("called")})
                if "<check>" in arm["label"]:
                    unnamed.append(f"external spoke {r} -> {arm['label']}")
            drawn = {arm["label"] for arm in arms[1:]}
            for arm in arms[1:]:
                through.append(f"{r} runs THROUGH the town: it has a spoke to {sp['label']} "
                               f"and a second to {arm['label']}")
            if sp.get("otherEnd") and sp["otherEnd"] not in drawn and not any(
                    sp["otherEnd"] in arm["stops"] for arm in arms[1:] + inward):
                through.append(f"{r} also reaches {sp['otherEnd']}, which no spoke draws "
                               f"(it is on no arm that leaves the town by its own road)")
            # OA-436, in place of A13: the label is a CHOICE wherever the route's
            # own patterns offer more than one end. See _end_candidates().
            if sp.get("endChoice"):
                alts = ", ".join(f"{c['place']} ({c['km']} km, on a {c['onPattern']}-stop pattern)"
                                 for c in sp["endChoice"])
                end_choices.append(f"**{r}** is labelled **{sp['label']}** "
                                   f"({sp['far_km']} km) -- it could also have been {alts}")
        elif not inward:
            # A ROUTE THAT GOT NO SPOKE AT ALL, when its own patterns reach out of
            # town. spoke_for_route() measures a direction by its LAST stop, so a
            # circular that returns to the bus station reads as never leaving --
            # and is then silently absent from "Buses from <Town>". Huntingdon's
            # AW1 is the measured case: the live sheet draws it to "The Alconburys"
            # and describes it as "circular via RAF Alconbury", and the draft gave
            # it nothing. Worse than the missing spoke, it made AW1 look like a
            # town-only service, which is why AW1X could not be folded onto it.
            # Named rather than guessed, for the same reason as item 16 (OA-436).
            alt = _end_candidates(ch, ll, anchor_ll, namer, None)
            if alt:
                places = ", ".join(f"{c['place']} ({c['km']} km)" for c in alt)
                end_choices.append(f"**{r}** got NO spoke, yet its own patterns reach {places} "
                                   f"-- a route that ends where it started reads as never "
                                   f"leaving town. Decide whether it needs one")
        t = termini_for_route(ch, ll, prefixes, namer, a.town,
                              path=(paths.get("routes") or {}).get(r), notes=end_notes)
        # A through route can loop at one end only, and then one side of either direction is a way
        # in: its name comes off, and the external sheet still says the bus goes there.
        if t and t.get("start") and only_comes_in((paths.get("routes") or {}).get(r), ch.get("ways"),
                                                  way_paths.get(r) or [], anchor_ll, reach_km):
            end_notes.append(f"**{r}**: \"to {t.pop('start')}\" was left off the road the bus only comes in by")
        if t:
            termini[r] = t
            for v in t.values():
                if "<check>" in v:
                    unnamed.append(f"terminus label {r} -> {v}")

    # ---- merge GTFS-declared route variants onto ONE spoke / ONE internal line.
    #      s3-config.md: "Pick the same lead as external[].routes" so a family keeps
    #      the same colour on both sheets.
    # A12: the test is the MATCHED PATH the sheet will draw (S2's routes_paths.json,
    # measured exactly as corridors_report.json measures it), and where each route
    # goes, taken from the spokes before the merge removes the members' own
    # entries. See variant_families() for why the stop list was not enough.
    families, fam_rejected = families_now()
    for lead, member, why in fam_rejected:
        print(f"  NOT merged onto {lead}: {member} -- {why}")
    externals, merged_away = merge_variant_families(draft, externals, families)
    # One box per destination, AFTER the variant merge (a bundled member is no badge)
    # and BEFORE the spread, which must see the true bearings. See the docstring.
    n_spokes = len(externals)
    by_route = copy.deepcopy(externals)      # for rejoin_until_it_fits(), below
    externals, kept_apart = one_box_per_destination(externals)
    if len(externals) < n_spokes:
        print(f"  one box per destination: {n_spokes} spokes became {len(externals)}")
    for k in kept_apart:
        print(f"  NOT one box: {k}")
    externals = decollide_bearings(externals)
    draft["external"] = externals
    if merged_away:
        print(f"  merged variants removed from the spokes and palette/order/desc/operators: "
              f"{', '.join(sorted(merged_away))}")
    # internalRoads: THE standard drawing model -- all 7 built towns use it. Gates
    # route badges, "to X" terminus arrows, road names/labels, the north arrow, the
    # version stamp and the focus compression (see gen_internal.js `IR`).
    reach = town_reach_km(a.radius_km, a.serve_km)
    draft["internalRoads"] = internal_roads_block(termini, merged_away, reach)
    # Plan C16 item 7: the hub and the river are in the frame, not on or past its edge; and the
    # frame slides to show a route that never leaves the town (frame_slide.js).
    frame_the_ground(draft["internalRoads"], s2, ll, anchor_ll, draft.get("features"), features_geo, reach,
                     prefixes, namer, a.town)
    with open(os.path.join(s2, "routes_intown_atco.json"), encoding="utf-8") as fh:
        intown_now = json.load(fh)
    named = park_and_ride_stops(intown_now, naptan_common_names(
        a.naptan, (x for atcos in intown_now.values() for x in atcos or [])), draft["anchor"])
    if named:
        draft["namedStops"] = named
    shared = shared_now.get("families", [])
    if families or shared:
        draft["internalCorridors"] = corridors_with_shared(families, shared)
    if not draft.get("features"):
        # gen_internal.js's no-features fallback ALWAYS synthesizes a "River Great
        # Ouse" label at a fixed position regardless of whether the town has one --
        # correct for St Ives/March (gated), a false claim anywhere else. An
        # explicit placeholder with labelPos:null suppresses it without touching
        # the shared engine (which would need the full byte-identical re-gate).
        draft["features"] = [{"key": "_none", "type": "generic", "label": "", "labelPos": None}]
    lead_of = {m: lead for lead, members in families.items() for m in members}
    through = through_routes(chains, prefixes, town_stops)
    titles = {r: title_facts(chains[r], x, ll, prefixes, anchor_ll, namer, a.town) for r, x in arms_of.items()}
    near = {r: near_ends(ch, ll, namer, a.town) for r, ch in chains.items()}
    via_of = {}
    for r in list(draft.get("internalDesc", {})):
        f = facts_by_route.get(r, {})
        via_of[r] = describe_via(r, a.town, externals, lead_of)
        draft["internalDesc"][r] = [describe_route(r, a.town, externals, termini, lead_of, through, titles, near),
                                    panel_subtitle(panel_days(f), via_of[r], "")]
    # THE SHARED-ROAD PANEL ROW (plan C16 item 10, engine 1.2). A merged variant is drawn as its
    # lead's line and nowhere else -- no line, no badge of its own -- and the merge took its panel
    # row too, so Chatteris' ZIP3 appeared nowhere on either the map or the panel, and a reader
    # holding a ZIP3 timetable could not tell it runs here. Its lead's row now names it. Not the
    # hand maps' design.panelCorridors badge stack: that stacks badges the map also draws, and a
    # draft's map does not draw the member, which T6's panel-undrawn check refused on the first
    # try. "The same way" is what the merge established (variant_families: the same matched path
    # to the same place), so it is a fact, not a guess.
    also_of = {lead: family_note(lead, members, {r: panel_days(f) for r, f in facts_by_route.items()})
               for lead, members in families.items() if members}
    for r, (out_arms, inward) in arms_of.items():
        if inward and not out_arms and str(titles.get(r) or "").endswith(f" – {a.town}"):
            also_of[r] = " · ".join(x for x in (INWARD_NOTE, also_of.get(r)) if x)
    for lead, also in also_of.items():
        if lead in draft.get("internalDesc", {}):
            draft["internalDesc"][lead][1] = panel_subtitle(panel_days(facts_by_route.get(lead, {})),
                                                            via_of.get(lead), "", also)
    # Journey times, from the two stops each spoke is drawn between (arm_minutes).
    def finish_spokes(spokes):
        left = []
        con = sqlite3.connect(a.db); cur = con.cursor()
        for e in spokes:
            legs = e.get("_legs") or [(e["route"], e["_from"], e["_to"])]
            best, whys = box_minutes(legs, lambda r, frm, to: arm_minutes(cur, r, frm, to, ll, namer))
            if best is not None:
                e["minutesToDestination"] = best
            left.extend(f"{r} to {e['label']}: {why}" for r, why in whys)
        con.close()
        for e in spokes:
            e.pop("_from", None); e.pop("_to", None); e.pop("_legs", None); e.pop("_own", None); e.pop("_called", None)
        for e in spokes:
            if part_week([e["route"], *[r for r in e.get("routes", []) if r != e["route"]]], families, facts_by_route):
                e["limited"] = True
        return left
    times_left = finish_spokes(externals)
    loops = local_loops(draft.get("panelOrder") or draft.get("routeOrder") or [], externals, draft["internalDesc"], a.town)
    if loops:
        draft["localLoops"] = loops
    # Headed by company where the panel has the room (panel_groups.js). One company too, since Peter
    # missed "Dews" on Ramsey's sheet: without it the sheet never says whose buses they are. Where
    # headings do not fit, each row names its company instead (engine 1.2.17).
    if draft.get("operators"):
        draft.setdefault("panelGroups", "ifRoom")
    pin_north(draft)
    frame_the_town(draft)
    # NOT SHOWN, DECLARED. A panel route with no stop in town has nothing to draw, and
    # the panel already prints "not shown on this map" on its row; verify_report.js
    # wants that written down as routes.json notShown[] (OA-049: someone has to write
    # the route down), and on an unattended draft the drafter is the someone. Read from
    # the same file S6's drawn-stop count reads, so the two cannot disagree; S-1b still
    # HARDs the declaration if the sheet draws the route after all. Crays Hill's 94 and
    # B5 were refused without it (buses-data plan, fourth sample, 30 Nov 2026).
    intown_now = json.load(open(os.path.join(s2, "routes_intown_atco.json"), encoding="utf-8"))
    not_shown = [r for r in (draft.get("panelOrder") or draft.get("routeOrder") or routes)
                 if r in intown_now and not intown_now[r]]
    if not_shown:
        draft["notShown"] = not_shown
    draft["validFrom"] = date.today().strftime("%B %Y")
    draft["version"] = "1.0"
    # The sheets say what they are. Without this both footers credit a bustimes.org
    # cross-check that never ran, and the watermark the module docstring promises was
    # on no sheet of the Phase 1 trial (buses-data, 2026-11-28). The generators read it
    # (gen_internal.js / gen_external_radial.js); a person deletes it at the S1 pass.
    draft["unreviewedDraft"] = True
    draft["subtitleViaOptional"] = True   # engine 1.1: a row may lose its "via" to say "not shown"
    public_sheet_keys(draft, a.page_name or a.town)
    draft["_bootstrap"] = ("Tier-2 auto-draft (process-efficiency-plan item 8, "
                           + date.today().isoformat() + "): unattended, unreviewed. See "
                           "DRAFT-REVIEW.md before treating this as a real leaflet.")

    # ---- THE COLOUR REGISTER (plan C15 item 2): each line keeps the colour it had; a new one
    #      takes the free colour most distinct from the lines sharing its roads; more lines than
    #      the palette has colours is refused, never drawn with a colour twice.
    reg_key = a.page_name or a.town
    register = (json.load(open(a.colours, encoding="utf-8")) if a.colours and os.path.isfile(a.colours)
                else {}) or {}
    lanes = [r for r in (draft.get("routeOrder") or []) if r in (draft.get("palette") or {})]
    lanes += [r for r in (draft.get("palette") or {}) if r not in lanes]
    water = any(f.get("type") in WATER_TYPES for f in draft.get("features", []))
    try:
        palette, colour_entry, colour_notes = colour_register.assign(
            register.get(reg_key), lanes, lane_neighbours(paths, lanes), date.today(), water=water)
    except (colour_register.TooManyRoutes, ValueError) as why:
        refuse_at_s1(town_dir, a.town, "colours", [str(why)], stage="S3")
    for n in colour_notes:
        print(f"  colour: {n}")
    draft["palette"] = palette
    draft["textOn"] = {r: colour_register.text_on(c) for r, c in palette.items()}
    if lanes:
        draft["titleColor"] = palette[lanes[0]]
    # ---- buses the feed lacks (plan C15 item 4): the register's sheet lines for this town.
    lacks = (json.load(open(a.feed_lacks, encoding="utf-8")) if a.feed_lacks and os.path.isfile(a.feed_lacks)
             else {}) or {}
    lack_notes = feed_lacks_notes((lacks.get("towns") or {}).get(reg_key), a.town,
                                  on_demand.note_lines(left_off) + ending_lines(ending))
    if lack_notes:
        draft["mapNotes"] = (draft.get("mapNotes") or []) + lack_notes

    s3 = node("stage.js", "new", "S3", cwd=town_dir)
    rj = os.path.join(s3, "routes.json")
    json.dump(draft, open(rj, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    # ---- frequency tiers (plan C15 item 5), read by derive_frequency.js from the S3 just written
    tiers = frequency_tiers(s3, os.path.join(s1, "gtfs-services.json"))
    if tiers and tiers.get("frequency"):
        draft["frequency"] = tiers["frequency"]
        draft.setdefault("design", {})["frequencyTiers"] = tiers["frequencyTiers"]
        for r, w in (tiers.get("words") or {}).items():
            if r in draft.get("internalDesc", {}):
                draft["internalDesc"][r] = [draft["internalDesc"][r][0],
                                            panel_subtitle(panel_days(facts_by_route.get(r, {})),
                                                           via_of.get(r), w, also_of.get(r, ""))]
        json.dump(draft, open(rj, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    json.dump(colour_entry, open(os.path.join(s3, "colours.json"), "w", encoding="utf-8"),
              indent=1, ensure_ascii=False)

    # approximate journey times -- every built town carries these; arm_minutes() filled
    # them above from each spoke's own two stops.
    filled = sum(1 for e in draft.get("external", []) if "minutesToDestination" in e)
    print(f"  {filled}/{len(draft.get('external', []))} spokes have a journey time")
    for t in times_left:
        print(f"    no time: {t}")

    # DESIGN.SPOKESPREAD, DRAWN BOTH WAYS (engine release 3, plan item 19): the external
    # sheet is drawn with and without the spread and the better kept, counting what lies
    # under the panels (spread_choice.js). The answer is written into routes.json, so a
    # rebuild draws the same sheet. A value already there is somebody's decision.
    if "spokeSpread" not in (draft.get("design") or {}):
        def drawn_both_ways(spokes):
            with open(rj, "w", encoding="utf-8") as fh:
                json.dump({**draft, "external": spokes}, fh, indent=2, ensure_ascii=False)
            p = subprocess.run([shutil.which("node") or "node", os.path.join(HERE, "spread_choice.js"),
                                "--s2", s2, "--routes", rj, "--json"], capture_output=True, text=True, encoding="utf-8")
            try:
                return json.loads(p.stdout)
            except ValueError:
                return {"choice": None, "why": (p.stderr.strip().splitlines() or ["no answer"])[-1]}

        def spokes_at(limit):
            spokes = decollide_bearings(one_box_per_destination(copy.deepcopy(by_route), limit)[0])
            finish_spokes(spokes)
            return spokes
        v = drawn_both_ways(draft["external"])
        if sheet_refused(v):
            fits = rejoin_until_it_fits(len(draft["external"]), spokes_at, drawn_both_ways)
            if fits:
                print(f"  {len(draft['external'])} spokes leave no room for the panels: joined again to {len(fits[0])}")
                draft["external"], v = fits
            with open(rj, "w", encoding="utf-8") as fh:
                json.dump(draft, fh, indent=2, ensure_ascii=False)
        print(f"  spokeSpread: {v.get('choice') or 'not chosen (' + v.get('why', 'no answer') + ')'}")
        if v.get("choice") == "spread":
            draft.setdefault("design", {})["spokeSpread"] = True
            json.dump(draft, open(rj, "w", encoding="utf-8"), indent=2, ensure_ascii=False)

    node("stage.js", "commit", "S3", s3, "--outputs", "routes.json,colours.json",
         "--note", "Tier-2 auto-draft: internalRoads + NaPTAN/ONS place names + GTFS durations",
         cwd=town_dir)

    # ---- S4: generate, routed through build_s4.js (OA-431) -- a bare copy-and-run
    #      of the two generators sets no SKILL_ASSETS, which engine_paths.js (OA-342)
    #      refuses: "no engine to resolve ... from". build_s4.js is the one place an
    #      S4's sheets are drawn (buses-data OA-310) and sets SKILL_ASSETS itself.
    s4 = node("stage.js", "new", "S4", "--bump", "major", cwd=town_dir)
    node("stage.js", "pull", "S2", s4, cwd=town_dir)
    node("stage.js", "pull", "S3", s4, cwd=town_dir)
    # both footer stamps (engine hash + design.sheetVersion) BEFORE generation, or
    # the sheets are drawn without them -- Chatteris v1.1 stamped after and both
    # footers read no "build 1.0" until the sheets were redrawn.
    node("stage.js", "stamps", s4, cwd=town_dir)
    check_frame(s4, complexity)
    rc = node_rc("build_s4.js", cwd=s4)
    refused = feature_label_refusals(os.path.join(s4, "build-warnings.txt")) if rc else ([], [])
    if rc and refused[0]:
        # THE DRAFTER RETRACTS ITS OWN PICK. bootstrap_town.py chose these features and
        # "auto" placed their labels, and the engine found no clear spot for the name --
        # 13 of the 15 S4 refusals in the Phase 1 trial (buses-data, 2026-11-28), "A11"
        # included, so no rule about the label's length would have prevented them. The
        # refusal is right and stays: what changes is that an unattended draft draws
        # the line unlabelled, in a new S3 run, rather than stopping on a choice nobody
        # made. A refusal of anything else still stops the draft, as before.
        draft = retract_feature_labels(draft, refused[0])
        feature_notes += [f"the label \"{t}\" was left off: the engine found no clear spot "
                          f"on the line for it (the line is still drawn)" for t in refused[0]]
        s3 = node("stage.js", "new", "S3", cwd=town_dir)
        rj = os.path.join(s3, "routes.json")
        json.dump(draft, open(rj, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
        json.dump(colour_entry, open(os.path.join(s3, "colours.json"), "w", encoding="utf-8"),
                  indent=1, ensure_ascii=False)
        node("stage.js", "commit", "S3", s3, "--outputs", "routes.json,colours.json",
             "--note", "Tier-2 auto-draft: feature labels the engine had no room for left off: "
                       + "; ".join(refused[0]), cwd=town_dir)
        node("stage.js", "pull", "S3", s4, cwd=town_dir)
        node("stage.js", "stamps", s4, cwd=town_dir)
        check_frame(s4, complexity)
        rc = node_rc("build_s4.js", cwd=s4)
    if rc:
        raise SystemExit(f"command failed ({rc}): build_s4.js -- see "
                         f"{os.path.join(s4, 'build-warnings.txt')}")
    # corridors_report.json is the engine's own confirmation of the bundles the
    # merge above proposed. s4-s5-build-and-render.md: "a family that warns should
    # be dropped, not shipped" -- so it is surfaced rather than silently accepted.
    # weak_family_rows() says what it used to read instead, and what that cost.
    weak_families = []
    cr_path = os.path.join(s4, "corridors_report.json")
    if os.path.exists(cr_path):
        try:
            weak_families = weak_family_rows(json.load(open(cr_path, encoding="utf-8")),
                                             {lead for lead, v in (draft.get("internalCorridors") or {}).items()
                                              if isinstance(v, dict) and v.get("style")})
        except Exception:
            pass
    # ---- T6: the silent-fault and sanity checks, before the build is committed (t6_checks says
    #      what refuses)
    t6_refused, t6_lines = t6_checks(s4, s1, a.naptan)
    outputs = ",".join(["internal.svg", "external.svg", "build-warnings.txt"]
                       + [f for f in ("silent-faults.json", "sanity.json", "corridors_report.json")
                          if os.path.exists(os.path.join(s4, f))])
    node("stage.js", "commit", "S4", s4, "--outputs", outputs,
         "--based-on", f"S2={os.path.basename(s2)};S3={os.path.basename(s3)}",
         "--note", "Tier-2 auto-draft build" + ("; REFUSED by the T6 checks" if t6_refused else ""),
         cwd=town_dir)

    # ---- S5: render. A refused build is still rendered and committed, so a person
    #      judging the sample can see what was refused and whether the refusal was
    #      right; only _latest/, the copy that is read as the town's sheets, is left.
    s5 = node("stage.js", "new", "S5", cwd=town_dir)
    node("stage.js", "pull", "S4", s5, cwd=town_dir)
    node("render.js", os.path.join(s5, "internal.svg"), os.path.join(s5, "internal.jpg"))
    node("render.js", os.path.join(s5, "external.svg"), os.path.join(s5, "external.jpg"))
    node("stage.js", "commit", "S5", s5, "--outputs", "internal.jpg,external.jpg", cwd=town_dir)
    if not t6_refused:
        node("refresh_latest.js", town_dir)
    t6_block = "\n".join(f"    {l}" for l in t6_lines)
    if t6_refused:
        t6_head = (f"\n> **REFUSED by the T6 checks.** This build drew something a person found\n"
                   f"> false or missing on the trial's sheets, or that S6's structural checks block. Its sheets are in `{os.path.relpath(s5, town_dir)}\\`,\n"
                   f"> not `_latest\\`, and `silent-faults.json` and `sanity.json` in the S4 run say what failed:\n>\n"
                   + "\n".join(f"> - {l}" for l in t6_lines
                               if not l.startswith("pass ") and not l.startswith("SANITY ONLY: no hard")) + "\n")
    else:
        t6_head = ""

    nocheck = "\n".join(f"   - {u}" for u in unnamed) or "   - (none -- every place name resolved confidently)"
    # A12: the proposals that were TURNED DOWN are the half a reviewer cannot
    # reconstruct. "No variants were bundled" reads as "the feed declared none";
    # naming the refusals says a merge was considered and why the map refused it.
    rejected_block = ("\n".join(f"    - **{m}** was NOT bundled onto {lead}: {why}"
                                for lead, m, why in fam_rejected)
                      if fam_rejected else
                      "    - (no bundle was proposed and turned down)")
    end_choice_block = ("\n".join(f"    - {c}" for c in end_choices)
                        if end_choices else
                        "    - (every spoke had exactly one candidate end)")
    through = [t for t in through if t.split(" ", 1)[0] not in merged_away]
    through_block = ("\n".join(f"    - {t}" for t in through)
                     or "    - (none -- every route ends in this town)")
    feature_block = "\n".join(f"   - {t}" for t in feature_notes)
    colour_block = "\n".join(f"   - {t}" for t in colour_notes) or "   - (no colour changed)"
    ends_block = ("\n".join(f"    - {t}" for t in end_notes) if end_notes else
                  "    - (every terminus name sits where its line ends or leaves the sheet)")
    times_block = ("\n".join(f"    - {t}" for t in times_left)
                   or "    - (every spoke has one)")
    apart_block = ("\n".join(f"    - {k}" for k in kept_apart)
                   or "    - (none -- every destination is one box)")
    if band == "GREEN":
        amber_block = ""
    else:
        rungs = "\n".join(f"- {r}" for r in ladder) or "- (no ladder offered)"
        amber_block = (
            f"\n> **This town scored {band}, not GREEN, after the road match.** The draft was still\n"
            f"> built (the skill's rule for AMBER is apply-the-mechanical-remedies-and-continue), but\n"
            f"> the map is carrying more overlap than the standard comfortably takes. The gate's\n"
            f"> remaining ladder, which needs a HUMAN decision because each rung is a claim about the\n"
            f"> real world, not a mechanical edit:\n>\n"
            + "\n".join(f"> {r}" for r in rungs.splitlines())
            + f"\n>\n> Metrics: `{json.dumps(complexity.get('metrics', {}))}`\n")
    review = os.path.join(town_dir, "DRAFT-REVIEW.md")
    open(review, "w", encoding="utf-8").write(f"""# {a.town} -- Tier-2 auto-draft, NOT reviewed

Built unattended by `draft_town.py` (process-efficiency-plan item 8, {date.today().isoformat()}).
Complexity: **{band}**{(" (" + "; ".join(curated) + ")") if curated else ""}. Images are in `_latest\\`.
{(centre_note + chr(10)) if centre_note else ""}{t6_head}{amber_block}
Before this ships as a real leaflet:

1. **Services (S1) were never cross-checked.** `verified-services.json` is straight
   GTFS/BODS with no bustimes.org pass and no operator-timetable check -- every route
   is flagged `"verified": false`. **Community / demand-responsive / pre-book services
   are NOT included** (BODS doesn't carry them) -- check bustimes.org's locality page
   by hand for anything missing. No `disagreements.docx` was produced.
2. **Route geometry came from the GTFS dataset's own trip patterns**, not a bustimes
   stop-order scrape -- it only ever draws what BODS itself thinks the route does; a
   route with no GTFS trips (pure DRT) is missing from the map entirely.
3. **{"No stops are missing coordinates." if not missing_coords else f"{len(missing_coords)} stop(s) had no GTFS lat/lon and were dropped from the drawn chains -- check for a route that looks truncated."}**
4. **Place names come from NaPTAN, and are only as good as its localities.** GTFS has
   no locality column and this region's operators publish street-level headsigns, so
   every terminus/intermediate place name is the stop's NaPTAN LocalityName, or for a
   stop NaPTAN does not know, the nearest ONS Index of Place Names locality.
   Anything that could not be resolved to a confident settlement is labelled `<check>`:
{nocheck}
   Search the config and both maps for `<check>` and replace by hand.
5. **{"No linear feature (river/canal/railway/road) was found or drawn -- add one by hand once you've confirmed a candidate." if draft["features"][0].get("key") == "_none" else "Linear feature(s) were auto-picked by bootstrap_town.py (top OSM ranked candidates) and never confirmed -- check they're right and watch the river-blue palette clash."}**
{feature_block}
6. **POIs are un-approved** -- the full auto OSM set was drawn without the normal
   human "does this list look right" pass.
7. **Colours come from the town's colour register** (`colours.json` in the S3 run; plan C15):
   a line keeps the colour it had, a new one took the free colour most distinct from the lines
   sharing its roads, and a recolouring is made by editing the register, never here.
{colour_block}
8. **`internalRoads` was configured with generic defaults**
   (`focus.coreKm 0.9 / comp 0.3`, `roadLabelMax 16`, `badgeEvery 70`, `maxEdgeKm
   {a.max_edge_km}`) -- these are March's values, not tuned to this town. Expect to
   adjust the zoom/compression so the town core fills the page, and check every
   "to X" terminus arrow landed on the right arm.
9. **No S6 verification (red-team) was run.** Run `stage.js new S6` and follow
   `references/s6-verify.md` before treating this as trustworthy.
10. **`internalDesc` subtitles are auto-generated** from the derived terminus, the GTFS days,
    the first two places each spoke passes, and each limited line's frequency phrase;
    line widths are the frequency tiers from S1 (derive_frequency.js) -- proofread the
    Services panel text.
{ends_block}
11. **Both sheets carry `unreviewedDraft: true` and `publicSheet`**, so the footer says
    the sheet was generated automatically on its build date and not checked by a person,
    with the licence, engine release and town page (engine 1.0.1; no watermark). Delete
    `unreviewedDraft` once the real S1 pass is done: the footer's bustimes.org credit
    becomes true and `publicSheet` is then ignored.
12. **{filled}/{len(draft.get("external", []))} external spokes have a journey time**, each
    timed between the two stops that spoke is drawn between. A spoke is left without
    one rather than given a number from another journey:
{times_block}
13. **Check the external map's spoke count against the Services legend** --
    `gen_external_radial.js` drops a spoke whose label box collides with another;
    fix `side`/`bearing` for any route that went missing. Spoke bearings were
    auto-spread to keep destination lozenges apart, so they are no longer the true
    compass bearings derived from the stops.
14. **{f"Route variants were bundled into one line/spoke: {json.dumps(families)}" if families else "No route variants were bundled."}**
    A bundled member has been taken out of the palette, the route order, the Services
    panel, the operator list and the lead's spoke: it is drawn as the lead, under the
    lead's number, and its stops are already on the lead's line. If a passenger needs
    its own number, give it a panel line AND a palette colour, never one without the other.
    It was only bundled because at least
    {int(MIN_CORUN*100)}% of the stops this map draws for it are the lead's AND both
    ends name the same destination -- but that is still a claim worth eyeballing.
{rejected_block}
    {("**Different routes sharing a road are drawn as one ribbon of touching lines, each in its own colour** (engine release 4): " + "; ".join(" + ".join(g) for g in shared) + ". Each keeps its panel row, badge and colour; the ribbon is drawn only where its members' own lines run together.") if shared else "No different routes were found sharing a road for long enough to draw as one ribbon."}
    {"**The engine's corridors_report.json flags these as weakly-overlapping (<0.6) -- s4-s5-build-and-render.md says drop a family that warns: " + "; ".join(weak_families) + "**" if weak_families else "The engine's overlap report raised no warnings." if families else ""}
15. **Routes running THROUGH the town get a spoke for each road out.** A spoke is one
    road away from the town, so a through service is drawn twice, once to each end,
    rather than leaving one end absent from "Buses from {a.town} to nearby places"
    (which reads to a passenger as "you cannot get there from here"). Check each pair
    is two real ends, and any end listed as drawn by no spoke:
{through_block}
16. **Where a spoke's label was a CHOICE, these are the ends it was chosen between.**
    The drafter picks the farthest end of the route's own stop patterns, which is a
    rule and not a fact: on the six spokes measured for this on 2026-09-22 the live
    sheet named the OTHER end every time -- Hinchingbrooke rather than Cambridge on
    St Ives' B, Bedford rather than Cambridge on St Neots' 905, Downham Market
    rather than Three Holes on Wisbech's 60. Which end a through route draws is a
    decision about the whole sheet, and a circular has no far end at all, so this
    lists the alternatives rather than guessing between them. Check each one:
{end_choice_block}
17. **Each destination is one box, with a badge for every bus that goes there.** Spokes
    naming the same place were merged (`external[].routes`), as the place radial does:
    the spoke is drawn in the first route's colour, ticks only the places every one of
    its buses calls at, and shows the fastest bus's time -- or no time, if any of its
    buses could not be timed (item 12 names which). A name whose spokes leave
    more than {SAME_DEST_DEG} degrees apart was left as two boxes, since one place lies
    one way; check that each of these really is the same place:
{apart_block}
18. **The T6 checks ran on this build** (buses-data plan, test T6). `silent_faults.js` checks
    the faults the trial found only by eye -- a "to X" on the wrong arm, a panel route with
    no spoke, a spoke under a panel, a badge in no panel, the anchor off the frame, an empty
    external sheet -- and a FAIL or BLIND refuses the build. So does a HARD from S6's
    structural checks (`verify_report.js --sanity-only`), which on a drafted town read
    the window the frame draws, not the ATCO block:
{t6_block}

Recommended next step: work through `references/s1-services.md` for a real S1 pass
(replacing the auto-drafted `verified-services.json`), then re-run S2 onward normally.
""")
    print(f"\nDraft complete: {a.town}")
    print(f"  Images: {os.path.join(town_dir, '_latest')}")
    print(f"  Review checklist: {review}")
    if unnamed:
        print(f"  {len(unnamed)} place name(s) flagged <check>")
    if through:
        print(f"  {len(through)} through-route note(s) -- see DRAFT-REVIEW item 15")
    if t6_refused:
        # Exit 1, as a build the S4 gate refuses does: the thing checked failed.
        print(f"REFUSED (T6 checks) -- see {review}; the sheets are in {s5}")
        sys.exit(1)


if __name__ == "__main__":
    main()
