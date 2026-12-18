#!/usr/bin/env python3
"""colour_register.py -- a drafted town's route colours, kept from one build to the next.

WHY. buses-data plan "Every English town, unattended", C15 item 2, rules decided by Peter on
3 December 2026. bootstrap_town.py gave each route TOL_BRIGHT[i % 8] by its place in the run's
service list, so a route added or withdrawn shifted every colour after it, and a ninth route wore
the first one's colour: Huntingdon's first public sheet drew 400 as 9, 401 as B, 904 as 66, AW1 as
T1 and AW1X as X2. A reader who learnt "the 904 is the green one" was wrong at the next rebuild, and
two routes in one colour on one sheet cannot be told apart at all.

THE RULES.
  * A register per town. A route keeps its colour for as long as it runs.
  * A new route takes the FREE colour most distinct from the routes sharing its roads, a colour's
    distinctness being its SMALLEST CIEDE2000 difference from them across four kinds of sight:
    normal vision and full-severity deuteranopia, protanopia and tritanopia (engine 1.2.13; buses-data
    "Development Docs/site-readiness-review_2026-12-04.md" A-04). Scored by normal vision alone, the
    palette's worst pairs are 4.4 apart to a deuteranope (#CCBB44, #E69F00), 5.1 to a protanope
    (#EE6677, #009988) and 3.2 to a tritanope (#EE6677, #EE7733), and a route keeps its colour for as
    long as it runs, so a pair chosen badly at a town's first build stays bad. A route sharing roads
    with none takes the first free colour in the palette's order, so a
    town's first build reads like the hand maps. On a sheet that draws water, a colour within
    WATER_MIN of the water is not offered while another is free (the cyan, at 8.5).
  * A withdrawn route's colour is held back for HOLD_DAYS before another route may take it, so a
    sheet pinned up last month does not show a new route in a withdrawn route's colour. If a town
    needs more colours than are free, the colours held back longest are released first, and the
    notes say so.
  * No repeats: PALETTE's twelve colours, and a town with more drawn lines than that is REFUSED
    (TooManyRoutes), never drawn with a colour twice.
  * A recolouring is a person's choice, made by editing the register's `colour` for a route; this
    module honours any edited colour, and refuses a register that gives two drawn routes one colour.
  * Not seeded from the hand maps' palettes: a town's register starts at its first unattended build.

THE PALETTE is the twelve colours the hand-built estate uses most, counted across the 22 shipped
configs on 3 December 2026: Tol Bright's six (its grey, which reads as a railway, left out), Tol's
teal, orange and indigo, Okabe-Ito's pink and amber, and Tol's vermilion. Wine (#882255) tied with
vermilion for twelfth, at four configs each, and lost because it sits 8.9 CIEDE2000 from the purple;
with vermilion the closest pair is the red and the pink at 14.9.

THE REGISTER ENTRY, one per town (busmaps `state/colours.json` holds them keyed by the town's name
as the catalogue spells it):

  {"palette": "busmaps-12",
   "routes":   {"<lane>": {"colour": "#RRGGBB", "since": "YYYY-MM-DD"}},
   "heldBack": {"#RRGGBB": {"route": "<lane>", "withdrawn": "YYYY-MM-DD", "until": "YYYY-MM-DD"}}}

A lane is what the sheet colours: a route, or the lead of a bundled family (the palette's key).
No CLI; draft_town.py and sample_build.py import it.
"""
import datetime as dt
import math
import re

PALETTE_NAME = "busmaps-12"
PALETTE = ["#4477AA", "#EE6677", "#228833", "#CCBB44", "#AA3377", "#009988",
           "#EE7733", "#332288", "#CC79A7", "#E69F00", "#66CCEE", "#CC3311"]
HOLD_DAYS = 182
WATER = "#9EC9E8"    # gen_internal.js's water, which no route may sit close to (style guide section 2)
WATER_MIN = 12
# Badge text is #111 on these and white on the rest: on every palette colour, whichever of the two
# reaches the higher contrast, and every one reaches 4.5:1 (WCAG 1.4.3; badge text is 6.8 to 11.3 pt
# bold, which is not "large"). Engine 1.2.13 moved the orange, the red and the teal here (review A-06):
# white on them was 2.87, 3.09 and 3.55:1, and #111 is 6.6, 6.0 and 5.3:1.
LIGHT = {"#CCBB44", "#66CCEE", "#E69F00", "#CC79A7", "#EE7733", "#EE6677", "#009988"}
HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")

# Machado, Oliveira and Fernandes (2009), severity 1.0, applied to linear RGB; with these the
# palette's worst pairs are the review's own figures. Normal vision is the identity.
VIEWS = {
    "normal": None,
    "deuteranopia": ((0.367322, 0.860646, -0.227968), (0.280085, 0.672501, 0.047413),
                     (-0.011820, 0.042940, 0.968881)),
    "protanopia": ((0.152286, 1.052583, -0.204868), (0.114503, 0.786281, 0.099216),
                   (-0.003882, -0.048116, 1.051998)),
    "tritanopia": ((1.255528, -0.076749, -0.178779), (-0.078411, 0.930809, 0.147602),
                   (0.004733, 0.691367, 0.303900)),
}


class TooManyRoutes(Exception):
    """The town draws more lines than the palette has colours, or its register repeats one."""


# ---------------------------------------------------------------------- CIEDE2000
def _linear(hexc):
    h = hexc.lstrip("#")
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]


def _lab(hexc, view=None):
    """CIELAB of a #RRGGBB colour, as seen with `view` (a VIEWS key; None or "normal" is normal vision)."""
    lin = _linear(hexc)
    m = VIEWS.get(view) if view else None
    if m:
        lin = [min(1.0, max(0.0, sum(m[i][j] * lin[j] for j in range(3)))) for i in range(3)]
    x =(0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047
    y = (0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2])
    z = (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 216 / 24389 else (24389 / 27 * t + 16) / 116
    fx, fy, fz = f(x), f(y), f(z)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def de2000(c1, c2, view=None):
    """CIEDE2000 between two #RRGGBB colours (kL = kC = kH = 1), as seen with `view` (a VIEWS key)."""
    L1, a1, b1 = _lab(c1, view)
    L2, a2, b2 = _lab(c2, view)
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cb = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360
    h2p = math.degrees(math.atan2(b2, a2p)) % 360
    dLp, dCp = L2 - L1, C2p - C1p
    if C1p * C2p == 0:
        dhp = 0
    elif abs(h2p - h1p) <= 180:
        dhp = h2p - h1p
    else:
        dhp = h2p - h1p - 360 if h2p > h1p else h2p - h1p + 360
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dhp / 2))
    Lbp, Cbp = (L1 + L2) / 2, (C1p + C2p) / 2
    if C1p * C2p == 0:
        hbp = h1p + h2p
    elif abs(h1p - h2p) <= 180:
        hbp = (h1p + h2p) / 2
    else:
        hbp = (h1p + h2p + 360) / 2 if h1p + h2p < 360 else (h1p + h2p - 360) / 2
    T = (1 - 0.17 * math.cos(math.radians(hbp - 30)) + 0.24 * math.cos(math.radians(2 * hbp))
         + 0.32 * math.cos(math.radians(3 * hbp + 6)) - 0.20 * math.cos(math.radians(4 * hbp - 63)))
    dth = 30 * math.exp(-(((hbp - 275) / 25) ** 2))
    Rc = 2 * math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7))
    Sl = 1 + 0.015 * (Lbp - 50) ** 2 / math.sqrt(20 + (Lbp - 50) ** 2)
    Sc, Sh = 1 + 0.045 * Cbp, 1 + 0.015 * Cbp * T
    Rt = -math.sin(math.radians(2 * dth)) * Rc
    return math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


def de_seen(c1, c2):
    """The smallest CIEDE2000 between two colours across VIEWS: how far apart they are to the reader
    who finds them closest. What a new route's colour is chosen by (engine 1.2.13)."""
    return min(de2000(c1, c2, v) for v in VIEWS)


def text_on(colour):
    return "#111" if colour.upper() in LIGHT else "#fff"


# ---------------------------------------------------------------------- the register
def empty_entry():
    return {"palette": PALETTE_NAME, "routes": {}, "heldBack": {}}


def _norm(entry):
    e = empty_entry()
    if isinstance(entry, dict):
        for r, v in (entry.get("routes") or {}).items():
            c = (v or {}).get("colour") if isinstance(v, dict) else v
            if not isinstance(c, str) or not HEX.match(c):
                raise ValueError(f"colour register: route {r} has no #RRGGBB colour ({c!r})")
            e["routes"][str(r)] = dict(v if isinstance(v, dict) else {}, colour=c.upper())
        for c, v in (entry.get("heldBack") or {}).items():
            if HEX.match(c) and isinstance(v, dict):
                e["heldBack"][c.upper()] = dict(v)
    return e


def _day(s):
    try:
        return dt.date.fromisoformat(str(s))
    except ValueError:
        return None


def assign(entry, lanes, neighbours=None, today=None, water=False):
    """The town's colours for this build.

    entry       the town's register entry as committed (None or {} for a town never built)
    lanes       the sheet's drawn lines in panel order (the palette's keys)
    neighbours  {lane: set(lane)} -- the lines each one shares roads with
    today       a date (default today); the register's dates are written from it
    water       the sheet draws a river, canal or lake

    -> (palette {lane: colour} in lanes order, the new entry, notes [str]). Raises TooManyRoutes.
    """
    today = today or dt.date.today()
    iso = today.isoformat()
    e = _norm(entry)
    lanes = [str(r) for r in lanes]
    neighbours = {str(k): {str(x) for x in v} for k, v in (neighbours or {}).items()}
    notes = []
    if len(lanes) > len(PALETTE):
        raise TooManyRoutes(f"{len(lanes)} lines to draw and {len(PALETTE)} colours in the palette; a sheet "
                            f"never draws two routes in one colour")
    active = {r: e["routes"][r]["colour"] for r in lanes if r in e["routes"]}
    seen = {}
    for r, c in active.items():
        if c in seen:
            raise TooManyRoutes(f"the colour register gives {seen[c]} and {r} the same colour {c}; a "
                                f"recolouring must leave every drawn route its own colour")
        seen[c] = r
    # Withdrawn: in the register, not drawn now. Its colour is held back unless a person's edit
    # already gave it to a route that is drawn.
    for r in [r for r in e["routes"] if r not in lanes]:
        c = e["routes"].pop(r)["colour"]
        if c not in seen:
            e["heldBack"][c] = {"route": r, "withdrawn": iso,
                                "until": (today + dt.timedelta(days=HOLD_DAYS)).isoformat()}
            notes.append(f"{r} is no longer drawn; its colour {c} is held back until "
                         f"{e['heldBack'][c]['until']}")
    for c in list(e["heldBack"]):
        until = _day(e["heldBack"][c].get("until"))
        if c in seen or until is None or until <= today:
            e["heldBack"].pop(c)
    new = [r for r in lanes if r not in active]
    free = [c for c in PALETTE if c not in seen and c not in e["heldBack"]]
    if len(new) > len(free):
        for c in sorted(e["heldBack"], key=lambda c: (e["heldBack"][c].get("until", ""), c)):
            if len(new) <= len(free):
                break
            was = e["heldBack"].pop(c)
            if c in PALETTE:
                free.append(c)
            notes.append(f"{c}, held back for {was.get('route')} until {was.get('until')}, was released early: "
                         f"the town needs more colours than are free")
    free = [c for c in PALETTE if c in free]          # palette order, whatever was released
    for r in new:
        near = [active[n] for n in sorted(neighbours.get(r, ())) if n in active]
        offer = [c for c in free if not water or de2000(c, WATER) >= WATER_MIN] or free

        def score(c):
            return (min((de_seen(c, o) for o in near), default=math.inf), -PALETTE.index(c))
        c = max(offer, key=score)
        free.remove(c)
        active[r] = c
        e["routes"][r] = {"colour": c, "since": iso}
        beside = sorted(n for n in neighbours.get(r, ()) if n in active and n != r)
        notes.append(f"{r} is new: {c}" + (f", the free colour most distinct from {', '.join(beside)}"
                                          if near else ", the first free colour"))
    e["routes"] = {r: e["routes"][r] for r in lanes}
    return {r: active[r] for r in lanes}, e, notes


def changed_colours(published, now, register_entry):
    """The gate's question (C15 item 2): which published routes changed colour, and was each change
    a person's edit to the register? published/now are {lane: colour} as drawn; register_entry is the
    town's entry as committed before the run. -> (edited [(lane, old, new)], unexplained [...])."""
    reg = _norm(register_entry or {})["routes"] if register_entry else {}
    edited, unexplained = [], []
    for r in sorted(set(published or {}) & set(now or {})):
        a, b = str(published[r]).upper(), str(now[r]).upper()
        if a == b:
            continue
        (edited if (reg.get(r) or {}).get("colour") == b else unexplained).append((r, a, b))
    return edited, unexplained
