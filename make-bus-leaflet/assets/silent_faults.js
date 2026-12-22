#!/usr/bin/env node
/*
 * silent_faults.js — the faults a person found by eye on unattended drafts, as checks
 * a machine runs on every build (buses-data plan, "Every English town, unattended",
 * test T6).
 *
 * WHY THIS EXISTS. The zero-touch trial of 27–30 November 2026 built thirty random
 * places with draft_town.py and judged every sheet as A4. Every sheet it called FALSE
 * passed every gate the engine had, and so did an external sheet with nothing on it.
 * Each fault below was found only by a person looking. An unattended catalogue has no
 * person, so each one is turned into a check here, and each was seen to go red on a
 * sheet from the trial that showed it before it was trusted
 * (tools/prove-red-silent-faults.js).
 *
 * WHAT IT READS. One built S4 (or S5) folder: internal.svg, external.svg, and the
 * inputs build_s4.js pulled into it — routes.json, routes_full_atco.json,
 * routes_intown_atco.json, atco2ll.json, build-meta.json — plus the NaPTAN register
 * (`_gtfs/naptan.sqlite`, found by walking up, or --naptan) for where a named place is.
 * It reads the DRAWN SHEET, not the config that asked for it, because every fault here
 * is a difference between the two: the drafter asked for something and the sheet says
 * something else, or the drafter never asked and nothing noticed.
 *
 * THE CHECKS, each with the trial sheet it was proved red on:
 *
 *   wrong-arm        An internal "to X" label on an arm leaving the other way from X.
 *                    All five FALSE verdicts in the re-run (Chard's "to Merriott" printed
 *                    north-west; Merriott is east). The test is the route's own chain,
 *                    not the straight bearing to X: for every route whose stops beyond
 *                    the drawn set reach X, the arm bearing is that of the first chain
 *                    stop past the drawn stops at the frame's reach. A label passes when
 *                    one such arm is within 90° of the label's bearing from the anchor,
 *                    the tolerance S6's direction check already uses. The chain rather
 *                    than the bearing to X because Bedlington's 2 runs south for 0.7 km
 *                    and then west for Morpeth, and its south label is true.
 *   panel-no-spoke   A route in the internal Services panel that names a destination
 *                    and leaves town (a stop 3 km or more from the anchor) but has no
 *                    badge on any external spoke. Cirencester in T1: the 54 and X54,
 *                    "Cirencester – Stroud", with no Stroud spoke. A town service or a
 *                    route whose destination is a suburb on the sheet is not one.
 *   spoke-under-panel A destination box or spoke badge on the external sheet under or
 *                    over a panel or the footer plate. Upper Saxondale in T1: the G4's
 *                    Bulwell box under the Operators panel.
 *   badge-no-panel   A badge drawn on a line or spoke whose number no panel on that sheet
 *                    lists. The grey variant badges of the re-run (Greatham,
 *                    Perranarworthal, Rudloe, Babraham), before claude-skills #413.
 *   anchor-off-frame The anchor's interchange square outside the internal map frame,
 *                    in a panel, or under the footer — or not drawn at all where nothing
 *                    else stands in for it. Matlock and Nailsworth in T1.
 *   empty-external   An external sheet with no spoke on it. East Rainton in T1.
 *   inward-exit      An internal "to X" at an exit no journey leaves by, only arrives by.
 *                    Ramsey's X31 (17 December 2026) goes out by Bury and Upwood and
 *                    comes in by Forty Foot; its line was drawn along the way in, with
 *                    "to Peterborough" where no bus goes to Peterborough. wrong-arm
 *                    passed it because the way in, read backwards, is an arm too.
 *
 * WHAT IT DOES NOT CHECK, from the same list in the plan: one destination in several
 * boxes (gone by construction since #418) and a centre box named after a stop (a
 * naming fault a reader notices, not a silent one).
 *
 * VERDICTS. Each check is `pass`, `fail` or `blind`. Blind means the check could not
 * find its subject — no anchor square to measure from, no register to place X with,
 * a sheet missing — and it is NEVER reported as a pass (references/conventions.md: a
 * check that cannot find its subject must exit non-zero). A single label whose place
 * cannot be found is listed as `unplaced` and does not blind the check, but a check
 * whose every label is unplaced is blind.
 *
 * Usage, from any folder:
 *   node silent_faults.js <build folder> [--naptan <naptan.sqlite>] [--json] [--out <file>]
 * Exit 0 every check passes; 1 at least one fails; 2 a check is blind or the folder is
 * not a build (and no check failed).
 *
 * Not in the engine hash and required by no generator, so changing it moves no map.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseSvg, textQuad } = require('./quality_metrics');

const T = {
  armTolDeg: 90,          // == verify_report.js's direction check
  outOfTownKm: 3,         // a chain reaching this far from the anchor leaves town
  placeNearKm: 2,         // a register place this close to a chain stop is on that chain
  farKm: 80,              // a register place of X's name further than this is another X
  minCutMm: 20,           // a label's cut nearer the anchor than this gives no bearing
  overlapMm: 0.5,         // a box must overlap a panel by this on both axes to be under it
  frameSlackMm: 0.5,      // the anchor square may touch the frame line
  armSpanReach: 2,        // an arm's bearings are read out to this many times the reach
  textOverFracX: 0.4,     // two labels sharing this much of the narrower one's width…
  textOverFracY: 0.5,     // …and this much of its height print as one garble
  panelRowMm: 6,          // a panel row's subtitle sits within this below its badge
  clipSlackMm: 1.0,       // text may cross the frame or trim by this much
  edgeStripMm: 40,        // an edge strip this long…
  edgeDepthMm: 12,        // …and this deep…
  inwardOffKm: 0.4,       // an exit this far from every way out is not one…
  inwardGainKm: 0.3,      // …when the way in runs this much nearer to it
  exitBearingDeg: 60,     // a printed "to X" this near an exit's bearing is that exit's
  edgeCrowdMarks: 8,      // …holding this many marks is crowded (third sample: usable max 7)
  armAcrossMm: 14,        // a spoke's badges may sit this far either side of its line (rows of three)
  endBadgeMm: 8,          // end-caption: an exit badge belongs to the "to X" whose box is this near it
  endClear: 0.6,          // …and a stop is at an end when this fraction of its distance to the other or nearer
  cutRatio: 3,            // cut-off: a stop this many times further by road than straight…
  cutExtraKm: 2,          // …and this much further, or unreachable, is cut off from the centre
  cutNearKm: 0.3,         // a route with a stop this near the centre serves it
  cutPieceNodes: 50,      // points join the road network only in a piece this big
  chordOffKm: 0.3,        // straight-line: a route's straight joins, off every road for this long inside the frame…
  chordInKm: 1.0,         // …or this long inside it at all…
  chordLongKm: 2.5,       // …when the join is longer than this end to end (match_routes.js maxEdgeKm)
  chordRoadKm: 0.06,      // a join within this of a road is on it
  chordReach: 1.4,        // the frame shows ground out to this many times the drafting circle
};

// ------------------------------------------------------------------ geometry
const RAD = Math.PI / 180;
function km(p, q) {
  const x = (q[1] - p[1]) * RAD * Math.cos((p[0] + q[0]) / 2 * RAD), y = (q[0] - p[0]) * RAD;
  return 6371 * Math.hypot(x, y);
}
function geoBearing(p, q) {               // degrees clockwise from north
  const x = (q[1] - p[1]) * Math.cos((p[0] + q[0]) / 2 * RAD), y = q[0] - p[0];
  return (Math.atan2(x, y) / RAD + 360) % 360;
}
function sheetBearing(a, b) {             // sheet y runs DOWN, north is up
  return (Math.atan2(b[0] - a[0], -(b[1] - a[1])) / RAD + 360) % 360;
}
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };

/* Two names for one place compare equal when they differ only in case, punctuation,
 * a bracketed qualifier ("Merriott (Somerset)") or "&"/"and". */
function normPlace(s) {
  return String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ')
    .replace(/\bst\b\.?/g, 'saint').replace(/[^a-z0-9]+/g, '');
}

// ------------------------------------------------------------- sheet reading
const inRect = (x, y, r, pad = 0) => x >= r.x0 - pad && x <= r.x1 + pad && y >= r.y0 - pad && y <= r.y1 + pad;
function overlap(a, b) {
  return Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > T.overlapMm
      && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > T.overlapMm;
}
/* Where a "to X" label's line is cut: the nearest point on the map frame. The label
 * is placed inboard of its cut (gen_internal.js inboardKeys), so its own centre can
 * sit nearly beside the anchor when the anchor is near an edge — West Hanningfield's
 * re-run sheet had its "to Chelmsford" 12 mm from the anchor, where a bearing between
 * the two says nothing about the arm. */
function cutOf(p, F) {
  if (!F) return p;
  const d = [[p[0] - F.x0, [F.x0, p[1]]], [F.x1 - p[0], [F.x1, p[1]]], [p[1] - F.y0, [p[0], F.y0]], [F.y1 - p[1], [p[0], F.y1]]];
  return d.reduce((m, x) => (x[0] < m[0] ? x : m))[1];
}
function quadCentre(t) {
  const q = textQuad(t);
  return [q.reduce((s, p) => s + p[0], 0) / 4, q.reduce((s, p) => s + p[1], 0) / 4];
}
/* A badge is a disc with its route number printed centred on it — the form
 * svg_primitives.js badge() and both external generators draw. */
function badgesOf(P) {
  const out = [];
  const label = (x, y) => P.texts.find(t => t.central && t.bold && Math.abs(t.x - x) < 0.05 && Math.abs(t.y - y) < 0.05);
  for (const c of P.circles) {
    if (c.r < 2) continue;
    const t = label(c.cx, c.cy);
    if (t && t.text.trim()) out.push({ label: t.text.trim(), cx: c.cx, cy: c.cy, r: c.r, hw: c.r, fill: c.fill, seq: c.seq });
  }
  /* A four-character key is drawn as a PILL, not a disc (svg_primitives.js badge(),
   * design.badgeFit): a <rect> as tall as the disc would be, its rx half that
   * height, its label centred on it. Reading only discs made Mepal's ZIP2 and ZIP3
   * invisible: no Services panel was found, two checks went blind and a usable
   * pair was refused (the fifth sample, 1 December). */
  for (const q of P.rects) {
    const w = q.x1 - q.x0, h = q.y1 - q.y0;
    if (h < 4 || w <= h || !(q.rx > 0) || Math.abs(q.rx - h / 2) > 0.05) continue;
    const cx = (q.x0 + q.x1) / 2, cy = (q.y0 + q.y1) / 2;
    const t = label(cx, cy);
    if (t && t.text.trim()) out.push({ label: t.text.trim(), cx, cy, r: h / 2, hw: w / 2, fill: q.fill, seq: q.seq, pill: true });
  }
  return out.sort((a, b) => a.seq - b.seq);
}
/* The panels on a sheet: gen_external_radial.js draws its operators panel and help
 * panel as white, 0.94-opaque boxes ruled in #ccc; footer.js draws the full-width
 * plate. A rect counts as a panel when it has that ruling and is big enough to hold
 * text, and the plate is added from parseSvg's footerTop. */
function panelsOf(P) {
  const out = P.rects.filter(r => r.stroked === '#ccc' && /^#?f{3,6}$|white/.test(r.fill) && (r.x1 - r.x0) > 15 && (r.y1 - r.y0) > 8)
    .map(r => ({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1, seq: r.seq, kind: 'panel' }));
  if (P.footerTop !== null) out.push({ x0: 0, y0: P.footerTop, x1: P.vb[2], y1: P.vb[3], seq: Infinity, kind: 'footer' });
  return out;
}
function readSheet(dir, name) {
  const f = path.join(dir, name + '.svg');
  return fs.existsSync(f) ? parseSvg(fs.readFileSync(f, 'utf8')) : null;
}
function readJson(dir, name) {
  const f = path.join(dir, name);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

/* The anchor as gen_internal.js draws it: a 3.4 mm #111 square with a 2 mm white
 * square inside it, then the interchange's name. The only mark of that shape. Under
 * design.anchorMark "explained" it may be a stop dot instead (anchor_mark.js): the dot
 * drawn immediately before the anchor's own bold name. */
function anchorOf(P, routes) {
  const sq = P.rects.filter(r => Math.abs(r.x1 - r.x0 - 3.4) < 0.02 && Math.abs(r.y1 - r.y0 - 3.4) < 0.02 && r.fill === '#111');
  const real = sq.filter(r => P.rects.some(w => w.seq === r.seq + 1 && Math.abs(w.x1 - w.x0 - 2) < 0.02 && /^#?f{3,6}$/.test(w.fill)));
  if (real.length || !(routes && routes.design && routes.design.anchorMark === 'explained')) return real.map(r => [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2]);
  return P.circles.filter(c => Math.abs(c.r - 0.8) < 0.02 && P.texts.some(t => t.seq === c.seq + 1 && t.bold && t.halo && t.text === routes.anchorLabel)).map(c => [c.cx, c.cy]);
}

/* The external sheet as gen_external_radial.js draws it: each spoke a 3.4 mm path,
 * each destination a #2e8b57 box, each badge on a spoke a disc not inside a panel
 * drawn before it. A badge inside a panel and drawn AFTER it is the panel's own; one
 * inside a panel and drawn BEFORE it is a spoke's badge the panel buries. */
function externalParts(P) {
  const panels = panelsOf(P);
  const boxes = P.rects.filter(r => r.fill === '#2e8b57').map(r => ({
    x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1, seq: r.seq,
    name: P.texts.filter(t => t.bold && inRect(t.x, t.y, r)).map(t => t.text.trim()).join(' '),
  }));
  const panelBadges = [], spokeBadges = [];
  for (const b of badgesOf(P)) {
    const own = panels.find(p => p.kind === 'panel' && inRect(b.cx, b.cy, p) && b.seq > p.seq);
    (own ? panelBadges : spokeBadges).push(b);
  }
  const ticks = P.texts.filter(t => t.halo && !t.bold).map(t => t.text.trim());
  return { panels, boxes, panelBadges, spokeBadges, ticks };
}

/* The internal sheet's Services panel: the column right of the map frame, a badge per
 * route with its description on the same row. */
function internalPanel(P) {
  const F = P.mapFrame;
  if (!F) return null;
  const rows = [];
  for (const b of badgesOf(P)) {
    if (b.cx <= F.x1 || (P.footerTop !== null && b.cy >= P.footerTop)) continue;
    const desc = P.texts.filter(t => t.x > b.cx + b.hw && Math.abs(t.y - b.cy) < 1.5 && !t.central)
      .sort((a, c) => a.x - c.x)[0];
    rows.push({ route: b.label, desc: desc ? desc.text : '', cy: b.cy });
  }
  return rows;
}
/* "Chard – Merriott / Taunton" -> ["Merriott", "Taunton"]. A line with no dash
 * ("Cirencester Town Service") names no destination, but "Circular from Hanley" does. */
function destinationsOf(desc) {
  const loop = /^Circular from (.+)$/.exec(String(desc).trim());
  if (loop) return [loop[1]];
  const m = String(desc).split(/\s[–—-]\s/);
  if (m.length < 2) return [];
  return m.slice(1).join(' – ').split(/\s*\/\s*|,\s*/).map(s => s.replace(/^via\s+/i, '').trim()).filter(Boolean);
}

// ------------------------------------------------------------ the register
function findRegister(dir, explicit) {
  if (explicit) return fs.existsSync(explicit) ? explicit : null;
  let d = path.resolve(dir);
  for (let i = 0; i < 12; i++) {
    const f = path.join(d, '_gtfs', 'naptan.sqlite');
    if (fs.existsSync(f)) return f;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}
function openRegister(file) {
  if (!file) return null;
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite is an experimental/.test(String(w && w.message || w)) ? undefined : emit.call(process, w, ...rest));
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } finally { process.emitWarning = emit; }
  const db = new DatabaseSync(file, { readOnly: true });
  const one = db.prepare('select LocalityName, ParentLocalityName, lat, lon from naptan where ATCOCode = ?');
  let byName = null;
  return {
    localitiesOf(atco) {
      const r = one.get(String(atco));
      return r ? [r.LocalityName, r.ParentLocalityName].filter(Boolean).map(normPlace) : [];
    },
    // Every stop the register files under a place or under a child of it: the
    // fallback for a place no chain stop is in. Built once, on first ask.
    pointsOf(name) {
      if (!byName) {
        byName = new Map();
        for (const r of db.prepare('select LocalityName, ParentLocalityName, lat, lon from naptan where lat is not null').all()) {
          for (const l of [r.LocalityName, r.ParentLocalityName]) {
            if (!l) continue;
            const k = normPlace(l);
            if (!byName.has(k)) byName.set(k, []);
            byName.get(k).push([r.lat, r.lon]);
          }
        }
      }
      return byName.get(normPlace(name)) || [];
    },
  };
}

// ---------------------------------------------------------------- the checks
function stopsOf(chain) {
  if (!chain) return [];
  const ds = (chain.directions && chain.directions.length) ? chain.directions : (chain.canonical ? [chain.canonical] : []);
  return ds.map(d => (Array.isArray(d) ? d : d.stops) || []);
}

/* The geographic reach of the internal frame from the anchor, which is where a route's
 * line is cut and its "to X" printed. A drafted town since claude-skills #417 (T3)
 * fits the frame to the stops within `coreRadiusKm` of the anchor and a square round
 * it, so that is the reach. A build without the key gets the drafter's default for it
 * (three quarters of the 1.6 km drafting radius). NOT the farthest stop of
 * routes_intown_atco.json, which holds the anchor's whole ATCO block: 13 km out at
 * Chudleigh Knighton, where measuring arms read the 508's turn south, well off the
 * sheet, as the arm it leaves by, and failed three true labels. Measuring near the
 * town is also the safe side: a label on the wrong arm is about 180° off at any
 * reach, while a line that bends after leaving (Bedlington's 2, south for 0.7 km and
 * then west for Morpeth) is only judged by the way it leaves. */
const DEFAULT_REACH_KM = 1.2;
function frameReach(intownCfg) {
  const r = intownCfg && +intownCfg.coreRadiusKm;
  return r > 0 ? r : DEFAULT_REACH_KM;
}

/* Each arm of each route: from the chain's stop nearest the anchor, walking outward
 * each way, the first stop at the frame's reach gives the bearing the line leaves the
 * sheet by; `beyond` is that stop and every one after it, which is where X must be.
 * Not every stop after the nearest one: Bedlington's 434 and 448 printed "to
 * Bedlington Station" off the north-west edge though both end at Clayton Arms on the
 * same sheet (re-run, 28 November), and counting the stops inside the frame let that
 * label find an arm it does not lead along. */
function armsOf(full, ll, anc, reach) {
  const arms = [];
  for (const r of Object.keys(full || {})) {
    const ds = (full[r].directions && full[r].directions.length) ? full[r].directions : [];
    for (const [di, stops0] of stopsOf(full[r]).entries()) {
      // The direction's own name is where its forward arm goes (GTFS headsign:
      // "Merriott (Somerset)", "Nottingham"), and it is the only way to place X when
      // X's stops are outside the register the build holds — Borrowash's i4 and IGO
      // in T1, whose Nottingham stops are in an area the trial's register left out.
      const toName = ds[di] && ds[di].name ? normPlace(ds[di].name) : null;
      const stops = stops0.filter(a => ll[a]);
      if (stops.length < 2) continue;
      const d = stops.map(a => km(anc, ll[a]));
      let m = 0;
      for (let i = 1; i < d.length; i++) if (d[i] < d[m]) m = i;
      if (d[m] > 2 * reach) continue;           // the route never comes onto the sheet
      for (const [fwd, walk] of [[true, stops.slice(m + 1)], [false, stops.slice(0, m).reverse()]]) {
        // A LOOP LEAVES THE REACH AND COMES BACK. Each stretch outside it is an arm of
        // its own, holding only its own stops; the last holds the rest of the route.
        // Taking the first stop past the reach as THE arm filed every later stop under
        // it, so Malmesbury's 99, which loops 1.6 km north round the town before
        // leaving south-east for Swindon, had its Swindon stops on a 341° arm, and a
        // true "to Swindon" at 136° failed; its C62 did the same to "to Cirencester"
        // (buses-data plan, third sample, 30 November 2026).
        const runs = [];
        let cur = null;
        for (const a of walk) {
          if (km(anc, ll[a]) >= reach) { if (!cur) runs.push(cur = []); cur.push(a); }
          else cur = null;
        }
        if (!runs.length) continue;              // it ends on the sheet: a terminus, not a cut
        runs.forEach((run, i) => {
          const rest = i === runs.length - 1 ? walk.slice(walk.indexOf(run[0])) : run;
          // THE SHEET CAN SHOW MORE THAN THE REACH. A drafted frame keeps a margin of
          // ground past the outermost town stop (fitMargin, 14 mm since the third
          // sample), and its edges are fisheye-compressed, so where a line is cut is
          // not a fixed distance. South Nutfield's 400 leaves north-west for Redhill,
          // turns south within the margin and is cut at the bottom-left, where its
          // true "to East Grinstead" sits — 99° from the bearing at the reach. So an
          // arm carries the bearing of each of its stops out to armSpanReach times the
          // reach, and a label within tolerance of any of them is on it.
          const span = [run[0], ...run.slice(1).filter(a => km(anc, ll[a]) <= T.armSpanReach * reach)];
          const bearings = span.map(a => geoBearing(anc, ll[a]));
          arms.push({ route: r, bearing: bearings[0], bearings, beyond: rest,
            toName: fwd && i === runs.length - 1 ? toName : null, fwd, exit: run[0] });
        });
      }
    }
  }
  return arms;
}

function checkWrongArm(b) {
  const id = 'wrong-arm';
  const P = b.internal;
  if (!P) return { id, verdict: 'blind', why: 'no internal.svg' };
  const labels = P.texts.filter(t => /^(to|from)\s+\S/i.test(t.text) && (!P.mapFrame || t.x <= P.mapFrame.x1) && !t.afterPlate);
  if (!labels.length) return { id, verdict: 'pass', why: 'no "to X" label on the internal sheet', labels: 0 };
  if (b.rotationDeg) return { id, verdict: 'blind', why: `the internal sheet is rotated ${b.rotationDeg}°, and this check reads north as up` };
  const ancSheet = anchorOf(P, b.routes);
  if (ancSheet.length !== 1) return { id, verdict: 'blind', why: `${ancSheet.length} anchor squares on the internal sheet, so there is no point to measure a bearing from` };
  const ancAtco = (b.intownCfg && b.intownCfg.anchor) || (b.routes && b.routes.anchor);
  const anc = ancAtco && b.ll[ancAtco];
  if (!anc) return { id, verdict: 'blind', why: `the anchor ${ancAtco || '(none)'} has no coordinate in atco2ll.json` };
  // Bearings are read from the anchor, so an anchor printed off the map — Folkestone's
  // in the Services panel in the re-run — gives none worth reading. anchor-off-frame
  // fails that sheet; this check says it could not look rather than passing it.
  if (P.mapFrame && !inRect(ancSheet[0][0], ancSheet[0][1], P.mapFrame, T.frameSlackMm)) return { id, verdict: 'blind', why: 'the anchor is printed outside the map frame, so no bearing can be read from it' };
  if (!b.register) return { id, verdict: 'blind', why: 'no NaPTAN register (_gtfs/naptan.sqlite), so no "X" can be placed' };
  const reach = frameReach(b.intownCfg);
  const arms = armsOf(b.full, b.ll, anc, reach);
  const unmeasured = [];
  const locCache = new Map();
  const locs = (a) => { if (!locCache.has(a)) locCache.set(a, b.register.localitiesOf(a)); return locCache.get(a); };
  const findings = [], unplaced = [];
  let checked = 0;
  for (const t of labels) {
    const name = t.text.replace(/^(to|from)\s+/i, '').trim();
    const key = normPlace(name);
    const at = cutOf(quadCentre(t), P.mapFrame);
    const lb = sheetBearing(ancSheet[0], at);
    // A cut this close to the anchor is a bearing over a few millimetres, and the
    // line can turn within them: Kingsbury's re-run anchor sat 5 mm above the bottom
    // edge with four labels round it, and its 76A leaves south before turning east for
    // Hurley. Since #417 the anchor has 0.5 km of ground on every side, so no drafted
    // sheet now has a cut this close; an older one is listed, not judged.
    if (Math.hypot(at[0] - ancSheet[0][0], at[1] - ancSheet[0][1]) < T.minCutMm) { unmeasured.push(t.text); continue; }
    // The arms whose stops past the cut are IN X, by the register's locality or
    // parent, or whose direction is named X; failing that, the arms that pass within
    // placeNearKm of X's stops.
    let cand = arms.filter(a => a.toName === key || a.beyond.some(s => locs(s).includes(key)));
    let how = 'chain';
    if (!cand.length) {
      // Only X's within farKm: the register is national, and Sandbach's "to Winsford"
      // (Cheshire) was placed at Winsford in Somerset.
      const pts = b.register.pointsOf(name).filter(p => km(anc, p) <= T.farKm);
      if (pts.length) {
        const cx = [median(pts.map(p => p[0])), median(pts.map(p => p[1]))];
        if (km(anc, cx) < reach) {
          // X is ON the sheet, no stop of it lies past any cut, and a "to X" sends the
          // reader off the sheet to find it. Asked before the near-match below, which
          // within 2 km would find an arm for any place this close to the anchor.
          findings.push({ label: t.text, at: at.map(v => +v.toFixed(1)), labelBearing: Math.round(lb), arms: [], off: null,
            how: `on-sheet: ${name} is ${km(anc, cx).toFixed(2)} km from the anchor, inside the frame's ${reach.toFixed(2)} km` });
          checked++;
          continue;
        }
        cand = arms.filter(a => a.beyond.some(s => km(cx, b.ll[s]) <= T.placeNearKm));
        how = 'near';
        if (!cand.length) { cand = [{ route: '(direct)', bearing: geoBearing(anc, cx) }]; how = 'direct'; }
      }
    }
    if (!cand.length) { unplaced.push(t.text); continue; }
    checked++;
    const offOf = (a) => Math.min(...(a.bearings || [a.bearing]).map(x => angDiff(x, lb)));
    const best = cand.reduce((m, a) => (offOf(a) < offOf(m) ? a : m));
    const off = offOf(best);
    if (off > T.armTolDeg) {
      findings.push({ label: t.text, at: at.map(v => +v.toFixed(1)), labelBearing: Math.round(lb),
        arms: cand.map(a => ({ route: a.route, bearing: Math.round(a.bearing) })), off: Math.round(off), how });
    }
  }
  if (!checked) return { id, verdict: 'blind', why: `none of the ${labels.length} labels could be judged: ${unplaced.length} name no place the register can find, ${unmeasured.length} are cut too near the anchor`, unplaced, unmeasured };
  return { id, verdict: findings.length ? 'fail' : 'pass', labels: labels.length, checked, reachKm: +reach.toFixed(2), findings, unplaced, unmeasured };
}

/* Distance from p to the stretch a-b, in km. */
function kmToLeg(p, a, b) {
  const kx = 111.32 * Math.cos(p[0] * RAD), ky = 111.32;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky;
  const L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
/* A DRAFTED SHEET ONLY (internalRoads.terminiLiteral): there each side of a line carries
 * its own end's name, so a caption can be traced to the road it sits on. In a hand
 * config the name belongs to the route and the engine chooses the cut.
 *
 * The ways out are `ways` of routes_full_atco.json where the drafter wrote it -- every
 * distinct journey from its first stop in the town onward -- and the usual journey of
 * each direction where it did not. Read stop to stop, not along the road the drafter
 * matched, so that this does not repeat the drafter's own test (only_comes_in()). */
function checkInwardExit(b) {
  const id = 'inward-exit';
  const P = b.internal, IR = b.routes && b.routes.internalRoads;
  if (!P) return { id, verdict: 'blind', why: 'no internal.svg' };
  if (!IR || IR.terminiLiteral !== true) return { id, verdict: 'pass', why: 'not a drafted sheet: its captions are not tied to a side' };
  const printed = P.texts.filter(t => /^to\s+\S/i.test(t.text) && (!P.mapFrame || t.x <= P.mapFrame.x1) && !t.afterPlate)
    .map(t => ({ key: normPlace(t.text.replace(/^to\s+/i, '')), at: cutOf(quadCentre(t), P.mapFrame) }));
  if (!printed.length) return { id, verdict: 'pass', why: 'no "to X" label on the internal sheet', exits: 0 };
  const ancSheet = anchorOf(P, b.routes), anc = b.ll[(b.intownCfg && b.intownCfg.anchor) || b.routes.anchor];
  if (ancSheet.length !== 1 || !anc) return { id, verdict: 'blind', why: 'no anchor to measure an exit from' };
  if (!b.paths || !b.full) return { id, verdict: 'blind', why: 'no routes_paths.json or routes_full_atco.json, so no exit can be placed on a road' };
  const reach = frameReach(b.intownCfg), findings = [];
  let exits = 0;
  for (const [route, t] of Object.entries(IR.termini || {})) {
    const pts = (b.paths[route] || {}).pts || [];
    if (pts.length < 2) continue;
    const dirs = stopsOf(b.full[route]).map(s => s.map(a => b.ll[a]).filter(Boolean));
    const legs = (chains) => chains.flatMap(c => c.slice(1).map((q, i) => [c[i], q]));
    const out = legs((b.full[route] || {}).ways || dirs), inn = legs(dirs);
    // THE START SIDE ONLY. match_routes.js lays the line in the direction's own order, so
    // its end is always a way out; read stop to stop, Brant Broughton's 1K leaves for
    // Newark 1.15 km from the road it takes, over one long leg.
    if (t && t.start) {
      const side = 'start', line = [...pts].reverse();
      let i = line.length - 1;
      while (i >= 0 && km(anc, line[i]) > reach) i--;
      if (i < 0) continue;                                    // never on the sheet
      const ex = line[Math.min(i + 1, line.length - 1)];
      const brg = geoBearing(anc, ex), key = normPlace(t[side]);
      if (!printed.some(l => l.key === key && angDiff(sheetBearing(ancSheet[0], l.at), brg) <= T.exitBearingDeg)) continue;
      exits++;
      // Which way the line runs as it leaves: the bearing over the last stretch to the exit.
      let j = Math.min(i + 1, line.length - 1) - 1;
      while (j > 0 && km(line[j], ex) < 0.2) j--;
      const away = geoBearing(line[Math.max(j, 0)], ex);
      const near = (ls, same) => Math.min(Infinity, ...ls.filter(([p, q]) => (angDiff(geoBearing(p, q), away) < 90) === same).map(([p, q]) => kmToLeg(ex, p, q)));
      const o = near(out, true), n = near(inn, false);
      if (o > T.inwardOffKm && n < o - T.inwardGainKm) findings.push({ route, label: `to ${t[side]}`, side, bearing: Math.round(brg), outKm: Number.isFinite(o) ? +o.toFixed(2) : null, inKm: +n.toFixed(2) });
    }
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', exits, findings };
}

/* END-CAPTION (engine 1.2.14, buses-data plan item 21). Holywell Row's 956 printed "to
 * Bury St Edmunds" on its way north to Lakenheath and "to Lakenheath" on its way south to
 * Bury, and every other check passed it: each caption names a place the 956 really goes,
 * and each sits on a road it really leaves by, so wrong-arm, which reads a route's arms
 * both ways, found an arm for each. The two were the wrong way round. The question is
 * the one inward-exit asks, put to the ends: which way do the journeys go once they have
 * called at the stop nearest the centre? Read off what is PRINTED, not the config: each
 * exit badge belongs to the "to X" whose box is nearest it, which says the caption is
 * printed for that route (a "to Mildenhall" beside the 80A says nothing about the 411),
 * and the config says which end it is, since a drafted sheet (terminiLiteral) prints
 * termini.start at the line's start cut and termini.end at its end. Each of the route's
 * directions that goes to X (its name, or the localities of its LAST stop: a stop on the
 * way the register files under a wider X is not where it goes, Girton's 6 passing
 * "Cambridge" stops on its way to Oakington), and does not start in X too (circular:
 * Dodworth's 22A starts and ends in Barnsley), leaves the sheet for good at the first
 * stop after its last one inside the frame (sheet_frame.js, the frame the generator
 * drew), walking on from the stop nearest the anchor; not at its first stop outside,
 * since a route may step out and back in (Cubert's 85 runs out along Holywell Road and
 * back before leaving for Truro). It leaves by the end of the drawn line, the cut the
 * generator made, that stop is clearly nearer (`endClear`). When
 * every such direction leaves by the other end, the caption is the wrong way round.
 * Neither bearings nor "before or after the anchor along the line" would do: Holywell
 * Row's 355 loops round the town and leaves by two ends on one side of it, and its 956
 * passes the anchor twice. A caption no direction reaches is listed and not judged:
 * wrong-arm already refuses a place it cannot find. */
function checkEndCaption(b) {
  const id = 'end-caption';
  const P = b.internal, IR = b.routes && b.routes.internalRoads;
  if (!P) return { id, verdict: 'blind', why: 'no internal.svg' };
  if (!IR || IR.terminiLiteral !== true) return { id, verdict: 'pass', why: 'not a drafted sheet: its captions are not tied to an end' };
  if (b.rotationDeg) return { id, verdict: 'blind', why: `the internal sheet is rotated ${b.rotationDeg}°, and this check reads north as up` };
  const ancSheet = anchorOf(P, b.routes), anc = b.ll[(b.intownCfg && b.intownCfg.anchor) || b.routes.anchor];
  if (ancSheet.length !== 1 || !anc) return { id, verdict: 'blind', why: 'no anchor to measure from' };
  if (!b.paths || !b.full) return { id, verdict: 'blind', why: 'no drawn line or journeys (routes_paths.json, routes_full_atco.json), so no end can be traced' };
  const labels = P.texts.filter(t => /^to\s+\S/i.test(t.text) && (!P.mapFrame || t.x <= P.mapFrame.x1) && !t.afterPlate)
    .map(t => { const q = textQuad(t); return { key: normPlace(t.text.replace(/^to\s+/i, '')), text: t.text,
      x0: Math.min(...q.map(p => p[0])), x1: Math.max(...q.map(p => p[0])), y0: Math.min(...q.map(p => p[1])), y1: Math.max(...q.map(p => p[1])) }; });
  // a label is beside, above or below its row: measure to its box, not its centre
  const gap = (l, bd) => Math.hypot(Math.max(l.x0 - bd.cx, 0, bd.cx - l.x1), Math.max(l.y0 - bd.cy, 0, bd.cy - l.y1));
  const owner = (bd) => { let best = null, d = T.endBadgeMm; for (const l of labels) { const e = gap(l, bd); if (e < d) { d = e; best = l; } } return best; };
  // The frame the generator drew (sheet_frame.js, the one copy), or the reach round the
  // anchor where it cannot be worked out.
  let inFrame = null;
  try { const F = require('./sheet_frame.js').internalFrame({ RJ: b.routes, dir: b.dir }); inFrame = F && F.inFrame; } catch (e) { inFrame = null; }
  if (!inFrame) { const reach = frameReach(b.intownCfg); inFrame = (p) => km(anc, p) <= reach; }
  const locCache = new Map();
  const locs = (a) => { if (!b.register) return []; if (!locCache.has(a)) locCache.set(a, b.register.localitiesOf(a)); return locCache.get(a); };
  const findings = [], unjudged = [], seen = new Set();
  let checked = 0;
  for (const bd of badgesOf(P)) {
    const l = owner(bd), route = bd.label, t = (IR.termini || {})[route];
    if (!l || !t || seen.has(route + '|' + l.key)) continue;
    // which end: on a drafted sheet cutLabels() prints termini.start at the line's start
    // cut and termini.end at its end cut, so the config says it, once the badge beside
    // the caption has said the caption is this route's
    const sides = ['start', 'end'].filter(k => typeof t[k] === 'string' && normPlace(t[k]) === l.key);
    if (sides.length !== 1) continue;
    seen.add(route + '|' + l.key);
    const side = sides[0], pts = (b.paths[route] || {}).pts || [], stopT = (b.paths[route] || {}).stopT || {};
    // the cuts as gen_internal.js makes them (its TRIM pass): the last frame crossing
    // before the first stop on the sheet, and the first after the last; a line can
    // leave the frame and come back between them (Holywell Row's 80A)
    const onSheet = Object.values(stopT).filter(o => o.i < pts.length - 1)
      .map(o => ({ k: o.i + o.t, p: [pts[o.i][0] + (pts[o.i + 1][0] - pts[o.i][0]) * o.t, pts[o.i][1] + (pts[o.i + 1][1] - pts[o.i][1]) * o.t] }))
      .filter(o => inFrame(o.p)).map(o => o.k);
    if (!onSheet.length) continue;
    const lo = Math.min(...onSheet), hi = Math.max(...onSheet);
    let ke = pts.length - 1, ks = 0;
    for (let k = Math.max(0, Math.floor(hi)); k < pts.length - 1; k++) if (inFrame(pts[k]) && !inFrame(pts[k + 1])) { ke = k; break; }
    for (let k = Math.min(pts.length - 1, Math.ceil(lo)); k > 0; k--) if (inFrame(pts[k]) && !inFrame(pts[k - 1])) { ks = k; break; }
    const ds = (b.full[route] && b.full[route].directions) || [];
    const ends = new Set();
    stopsOf(b.full[route]).forEach((chain, di) => {
      const st = chain.filter(a => b.ll[a]);
      if (st.length < 2) return;
      let m = 0;
      st.forEach((a, i) => { if (km(anc, b.ll[a]) < km(anc, b.ll[st[m]])) m = i; });
      const walk = st.slice(m + 1);
      let last = -1;
      walk.forEach((a, i) => { if (inFrame(b.ll[a])) last = i; });
      const rest = walk.slice(last + 1);
      if (!rest.length) return;                               // it ends on the sheet
      const toName = ds[di] && ds[di].name ? normPlace(ds[di].name) : null;
      // it goes to X when its destination is X: the direction's name, or else the
      // localities of its last stop; a stop on the way that the register places in a
      // wider X (Girton's 6 passes stops it files under Cambridge on the way to
      // Oakington) is not where it goes, and a chain that starts in X too is circular
      const inX = (a) => locs(a).includes(l.key);
      const named = toName && (toName === l.key || toName.startsWith(l.key + ' '));
      if (!(named || inX(st[st.length - 1]))) return;
      if (inX(st[0])) return;
      const p = b.ll[rest[0]], dS = km(p, pts[ks]), dE = km(p, pts[ke]);
      if (Math.min(dS, dE) <= T.endClear * Math.max(dS, dE)) ends.add(dS < dE ? 'start' : 'end');
    });
    if (!ends.size) { unjudged.push(`${route} ${l.text}`); continue; }
    checked++;
    if (!ends.has(side)) findings.push({ route, label: l.text, side, leaves: [...ends].join('/') });
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', checked, findings, unjudged };
}

/* CUT-OFF (engine 1.2.14, buses-data plan item 21). Flushing's sheet drew Falmouth's
 * buses, across the harbour, as Flushing's, and Owston Ferry's drew the 61, 367 and 963
 * along the far bank of the Trent: each stop was within the drafting circle as the crow
 * flies and nowhere near by road, and nothing on either sheet said so. The plan asked
 * for a test on mapped water, but the water that does this is not always in the build:
 * the local OpenStreetMap index keeps `waterway` and not `natural`, so Owston Ferry's
 * Trent is there and Flushing's harbour, which is sea, is not. What both have in common
 * is the road. A bridge is a road across the water, so a stop that is cut off from the
 * centre by water except at a bridge is one the road network reaches only the long way
 * round, or not at all. The network is S2's own (_roads_osm.json, the frame's streets
 * with a margin). A route is CUT OFF when every one of its stops within the frame's
 * reach, other than any by the centre, is at least `cutRatio` times and `cutExtraKm`
 * further by road than straight, or unreachable; a route with a stop by the centre
 * (`cutNearKm`) is not. One cut-off route refuses the sheet. Points join the network at
 * its nearest non-service road in a piece of at least `cutPieceNodes` nodes, so that a
 * car park's own spur cannot cut the centre off from everything. */
function roadGraph(osm) {
  const adj = new Map(), pos = new Map(), main = new Set();
  for (const e of (osm && osm.elements) || []) {
    if (e.type !== 'way' || !e.nodes || !e.geometry || e.nodes.length !== e.geometry.length) continue;
    const svc = (e.tags && e.tags.highway) === 'service';
    e.nodes.forEach((n, i) => { pos.set(n, [e.geometry[i].lat, e.geometry[i].lon]); if (!svc) main.add(n); });
    for (let i = 1; i < e.nodes.length; i++) {
      const a = e.nodes[i - 1], c = e.nodes[i], w = km(pos.get(a), pos.get(c));
      if (!adj.has(a)) adj.set(a, []); if (!adj.has(c)) adj.set(c, []);
      adj.get(a).push([c, w]); adj.get(c).push([a, w]);
    }
  }
  const piece = new Map(), size = new Map();
  let id = 0;
  for (const n of adj.keys()) {
    if (piece.has(n)) continue;
    const st = [n]; piece.set(n, id); let k = 0;
    while (st.length) { const x = st.pop(); k++; for (const [y] of adj.get(x)) if (!piece.has(y)) { piece.set(y, id); st.push(y); } }
    size.set(id++, k);
  }
  const snaps = [...main].filter(n => adj.has(n) && size.get(piece.get(n)) >= T.cutPieceNodes);
  const snap = (p) => { let best = null, d = Infinity; for (const n of snaps) { const e = km(p, pos.get(n)); if (e < d) { d = e; best = n; } } return best === null ? null : { n: best, d }; };
  const from = (src) => {
    const dist = new Map([[src, 0]]), heap = [[0, src]];
    const push = (x) => { heap.push(x); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) { const [d, x] = pop(); if (d > dist.get(x)) continue; for (const [y, w] of adj.get(x)) { const e = d + w; if (!dist.has(y) || e < dist.get(y)) { dist.set(y, e); push([e, y]); } } }
    return dist;
  };
  return { snap, from, nodes: adj.size };
}

function checkCutOff(b) {
  const id = 'cut-off';
  if (!b.internal) return { id, verdict: 'blind', why: 'no internal.svg' };
  const ancAtco = (b.intownCfg && b.intownCfg.anchor) || (b.routes && b.routes.anchor);
  const anc = ancAtco && b.ll[ancAtco];
  if (!anc) return { id, verdict: 'blind', why: 'no anchor to measure from' };
  if (!b.full || !b.paths) return { id, verdict: 'blind', why: 'no routes_full_atco.json or routes_paths.json' };
  if (!b.roads) return { id, verdict: 'blind', why: 'no _roads_osm.json, so no stop can be reached by road' };
  const G = roadGraph(b.roads), at = G.snap(anc);
  if (!at) return { id, verdict: 'blind', why: `no road in a piece of ${T.cutPieceNodes} nodes or more near the anchor` };
  const dist = G.from(at.n), reach = frameReach(b.intownCfg), findings = [];
  let checked = 0;
  for (const route of Object.keys(b.paths)) {
    const stops = [...new Set(stopsOf(b.full[route]).flat())].filter(a => b.ll[a] && km(anc, b.ll[a]) <= reach);
    if (!stops.length) continue;
    checked++;
    if (stops.some(a => km(anc, b.ll[a]) < T.cutNearKm)) continue;
    const far = stops.map(a => {
      const s = km(anc, b.ll[a]), q = G.snap(b.ll[a]);
      const d = q && dist.has(q.n) ? dist.get(q.n) + at.d + q.d : Infinity;
      return { a, s, d };
    });
    if (far.every(x => x.d >= Math.max(T.cutRatio * x.s, x.s + T.cutExtraKm))) {
      const w = far.reduce((m, x) => (x.s < m.s ? x : m));
      findings.push({ route, stops: far.length, nearestKm: +w.s.toFixed(2), byRoadKm: Number.isFinite(w.d) ? +w.d.toFixed(1) : null });
    }
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', checked, roadNodes: G.nodes, findings };
}

/* STRAIGHT-LINE (engine 1.2.17, buses-data). Where match_routes.js finds no road between two
 * stops it joins them with a straight line and writes `null` for that edge, and nothing read it:
 * Downside's 216 and UK910 crossed the sheet as two straight lines 30 km long, which Peter found
 * on the contact sheets. Most such joins are harmless, a few hundred metres along a real straight
 * street, so what counts is the length inside the frame that no road runs beside, a route's
 * joins added together, or a long join that shows for a kilometre whatever it runs beside.
 * Over the newest build of 755 places (22 December 2026) eleven fail, among them Locking,
 * whose W1 crosses fields, and Chirk Bank, whose Welsh half has no roads in the England extract. */
function checkStraightLine(b) {
  const id = 'straight-line';
  if (!b.internal) return { id, verdict: 'blind', why: 'no internal.svg' };
  const ancAtco = (b.intownCfg && b.intownCfg.anchor) || (b.routes && b.routes.anchor);
  const anc = ancAtco && b.ll[ancAtco];
  if (!anc) return { id, verdict: 'blind', why: 'no anchor to measure from' };
  if (!b.paths) return { id, verdict: 'blind', why: 'no drawn lines (routes_paths.json)' };
  if (!b.roads) return { id, verdict: 'blind', why: 'no streets from S2 (_roads_osm.json), so no line can be laid on a road' };
  const reach = T.chordReach * frameReach(b.intownCfg), findings = [], STEP = 0.02;
  // Road points every 20 m or so, in cells wider than chordRoadKm each way at our latitudes.
  let cells = null;
  const key = (p) => Math.floor(p[0] * 1000) + ',' + Math.floor(p[1] * 600);
  const nearRoad = (p) => {
    if (!cells) {
      cells = new Map();
      for (const e of b.roads.elements || []) for (let i = 1; i < (e.geometry || []).length; i++) {
        const u = e.geometry[i - 1], v = e.geometry[i], n = Math.max(1, Math.ceil(km([u.lat, u.lon], [v.lat, v.lon]) / STEP));
        for (let k = 0; k <= n; k++) {
          const q = [u.lat + (v.lat - u.lat) * k / n, u.lon + (v.lon - u.lon) * k / n], c = key(q);
          if (!cells.has(c)) cells.set(c, []);
          cells.get(c).push(q);
        }
      }
    }
    for (const i of [-0.001, 0, 0.001]) for (const j of [-1 / 600, 0, 1 / 600])
      if ((cells.get(key([p[0] + i, p[1] + j])) || []).some(q => km(p, q) < T.chordRoadKm)) return true;
    return false;
  };
  for (const [route, r] of Object.entries(b.paths)) {
    let off = 0, longIn = 0, long = 0;
    (r.edges || []).forEach((e, i) => {
      const u = r.pts[i], v = r.pts[i + 1];
      if (e !== null || !u || !v) return;
      const len = km(u, v), n = Math.max(1, Math.ceil(len / STEP));
      let inside = 0;
      for (let k = 0; k < n; k++) {
        const p = [u[0] + (v[0] - u[0]) * (k + 0.5) / n, u[1] + (v[1] - u[1]) * (k + 0.5) / n];
        if (km(anc, p) > reach) continue;
        inside += len / n;
        if (!nearRoad(p)) off += len / n;
      }
      if (inside > 0) long = Math.max(long, len);
      if (len > T.chordLongKm) longIn += inside;
    });
    if (off >= T.chordOffKm || longIn >= T.chordInKm) findings.push({ route, offRoadKm: +off.toFixed(2), longKm: +long.toFixed(1) });
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', checked: Object.keys(b.paths).length, findings };
}

function checkPanelNoSpoke(b) {
  const id = 'panel-no-spoke';
  if (!b.internal || !b.external) return { id, verdict: 'blind', why: 'needs both sheets' };
  const rows = internalPanel(b.internal);
  if (!rows || !rows.length) return { id, verdict: 'blind', why: 'no Services panel found on the internal sheet' };
  const ancAtco = (b.intownCfg && b.intownCfg.anchor) || (b.routes && b.routes.anchor);
  const anc = ancAtco && b.ll[ancAtco];
  if (!anc) return { id, verdict: 'blind', why: 'the anchor has no coordinate, so "leaves town" cannot be measured' };
  const X = externalParts(b.external);
  const onSpoke = new Set(X.spokeBadges.map(s => s.label));
  const findings = [];
  for (const row of rows) {
    // "Winstanley Park – Worthington" names no way OUT: it is a bus that only comes in
    // (draft_town.py title_facts), and a sheet of buses FROM the town must not draw it.
    const dests = destinationsOf(row.desc).filter(d => d !== (b.routes && b.routes.town));
    if (!dests.length) continue;
    const chain = b.full && (b.full[row.route] || Object.entries(b.full).find(([k]) => k.toUpperCase() === row.route.toUpperCase())?.[1]);
    const dists = stopsOf(chain).flat().filter(a => b.ll[a]).map(a => km(anc, b.ll[a]));
    const far = Math.max(0, ...dists);
    if (far < T.outOfTownKm) continue;
    // How near the route comes to the anchor, as evidence: a declared not-shown row
    // whose nearest stop is kilometres away is a route the draft listed without its
    // in-town stops (Ripon's 159 at 27.7 km, Downton's PR9 at 6.8 km), not a lost spoke.
    const near = dists.length ? Math.min(...dists) : null;
    if (!onSpoke.has(row.route)) findings.push({ route: row.route, panel: row.desc, farKm: +far.toFixed(1), nearKm: near === null ? null : +near.toFixed(1) });
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', rows: rows.length, findings };
}

function checkSpokeUnderPanel(b) {
  const id = 'spoke-under-panel';
  if (!b.external) return { id, verdict: 'blind', why: 'no external.svg' };
  const X = externalParts(b.external);
  const findings = [];
  for (const p of X.panels) {
    for (const bx of X.boxes) if (overlap(bx, p)) findings.push({ what: 'box', name: bx.name, under: p.kind, at: [+bx.x0.toFixed(1), +bx.y0.toFixed(1)] });
    for (const s of X.spokeBadges) {
      const box = { x0: s.cx - s.hw, y0: s.cy - s.r, x1: s.cx + s.hw, y1: s.cy + s.r };
      if (overlap(box, p)) findings.push({ what: 'badge', name: s.label, under: p.kind, at: [+s.cx.toFixed(1), +s.cy.toFixed(1)] });
    }
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', boxes: X.boxes.length, findings };
}

function checkBadgeNoPanel(b) {
  const id = 'badge-no-panel';
  const findings = [];
  let seen = 0;
  if (b.external) {
    const X = externalParts(b.external);
    const listed = new Set(X.panelBadges.map(p => p.label));
    if (X.spokeBadges.length && !listed.size) return { id, verdict: 'blind', why: 'the external sheet has spoke badges and no panel listing any route' };
    for (const s of X.spokeBadges) { seen++; if (!listed.has(s.label)) findings.push({ sheet: 'external', badge: s.label, at: [+s.cx.toFixed(1), +s.cy.toFixed(1)] }); }
  }
  if (b.internal && b.internal.mapFrame) {
    const rows = internalPanel(b.internal) || [];
    const listed = new Set(rows.map(r => r.route));
    const F = b.internal.mapFrame;
    const onMap = badgesOf(b.internal).filter(c => inRect(c.cx, c.cy, F));
    if (onMap.length && !listed.size) return { id, verdict: 'blind', why: 'the internal sheet has badges and no Services panel' };
    for (const c of onMap) { seen++; if (!listed.has(c.label)) findings.push({ sheet: 'internal', badge: c.label, at: [+c.cx.toFixed(1), +c.cy.toFixed(1)] }); }
  }
  if (!b.external && !b.internal) return { id, verdict: 'blind', why: 'no sheets' };
  // one finding per sheet and number, with how many times it is drawn
  const agg = new Map();
  for (const f of findings) { const k = f.sheet + ' ' + f.badge; if (!agg.has(k)) agg.set(k, { ...f, times: 0 }); agg.get(k).times++; }
  return { id, verdict: agg.size ? 'fail' : 'pass', badges: seen, findings: [...agg.values()] };
}

function checkAnchorOffFrame(b) {
  const id = 'anchor-off-frame';
  const P = b.internal;
  if (!P) return { id, verdict: 'blind', why: 'no internal.svg' };
  if (!P.mapFrame) return { id, verdict: 'blind', why: 'the internal sheet has no map frame (clipPath)' };
  const sq = anchorOf(P, b.routes);
  if (!sq.length) {
    // gen_internal.js leaves the square out when a coreBox or an internalDiagram
    // lozenge stands for the interchange. Anything else means it was never drawn.
    const r = b.routes || {};
    if (r.coreBox || r.internalDiagram || (r.internalRoads && r.internalRoads.coreBox)) return { id, verdict: 'pass', why: 'a coreBox or diagram lozenge stands for the anchor' };
    return { id, verdict: 'fail', findings: [{ why: 'no anchor square, and no anchor dot, is drawn on the internal sheet' }] };
  }
  const F = P.mapFrame, s = T.frameSlackMm, findings = [];
  for (const [x, y] of sq) {
    if (!inRect(x, y, F, s)) findings.push({ at: [+x.toFixed(1), +y.toFixed(1)], why: `outside the map frame ${F.x0},${F.y0}–${F.x1},${F.y1}` });
    else if (P.footerTop !== null && y + 1.7 > P.footerTop) findings.push({ at: [+x.toFixed(1), +y.toFixed(1)], why: `under the footer, which starts at ${P.footerTop}` });
    else for (const p of panelsOf(P)) if (p.kind === 'panel' && inRect(x, y, p)) findings.push({ at: [+x.toFixed(1), +y.toFixed(1)], why: 'inside a panel' });
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', findings };
}

function checkEmptyExternal(b) {
  const id = 'empty-external';
  if (!b.external) return { id, verdict: 'blind', why: 'no external.svg' };
  const X = externalParts(b.external);
  const spokes = Math.max(X.boxes.length, X.spokeBadges.length);
  return { id, verdict: spokes ? 'pass' : 'fail', spokes, findings: spokes ? [] : [{ why: 'the external sheet draws no spoke, no destination box and no badge' }] };
}

// ---------------------------------------------- the third sample's round (30 Nov)
const boxOf = (t) => { const q = textQuad(t); return { x0: Math.min(...q.map(p => p[0])), y0: Math.min(...q.map(p => p[1])), x1: Math.max(...q.map(p => p[0])), y1: Math.max(...q.map(p => p[1])) }; };
/* Ordinary words on the sheet: not a badge's digits, not the draft watermark or the
 * title (both far larger than any label), not rotated road names. */
const isPlainText = (t) => !t.central && t.size <= 6 && Math.abs(t.rot || 0) < 1 && t.text.trim();

function checkTextOverText(b) {
  const id = 'text-over-text';
  const P = b.internal;
  if (!P || !P.mapFrame) return { id, verdict: 'blind', why: 'no internal sheet with a map frame' };
  const F = P.mapFrame;
  const ts = P.texts.filter(t => isPlainText(t) && !t.afterPlate && inRect(t.x, t.y, F)).map(t => ({ t, b: boxOf(t) }));
  const findings = [];
  for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
    const A = ts[i].b, B = ts[j].b;
    const ox = Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0), oy = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0);
    const w = Math.min(A.x1 - A.x0, B.x1 - B.x0), h = Math.min(A.y1 - A.y0, B.y1 - B.y0);
    if (ox >= T.textOverFracX * w && oy >= T.textOverFracY * h)
      findings.push({ a: ts[i].t.text.trim(), b: ts[j].t.text.trim(), at: [+ts[i].t.x.toFixed(1), +ts[i].t.y.toFixed(1)] });
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', texts: ts.length, findings };
}

function checkPanelUndrawn(b) {
  const id = 'panel-undrawn';
  const P = b.internal;
  if (!P || !P.mapFrame) return { id, verdict: 'blind', why: 'no internal sheet with a map frame' };
  const F = P.mapFrame;
  const rows = [];
  for (const c of badgesOf(P)) {
    if (c.cx <= F.x1 || (P.footerTop !== null && c.cy >= P.footerTop)) continue;
    rows.push({ route: c.label, fill: c.fill, cy: c.cy, cx: c.cx });
  }
  if (!rows.length) return { id, verdict: 'blind', why: 'no Services panel found on the internal sheet' };
  const byFill = new Map();
  for (const r of rows) byFill.set(r.fill, (byFill.get(r.fill) || 0) + 1);
  const inF = (x, y) => inRect(x, y, F);
  const inked = (col) => P.strokes.some(s => s.stroke === col && s.w >= 0.5 && (() => {
    const [p, q] = s.seg, n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])));
    for (let k = 0; k <= n; k++) if (inF(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n)) return true;
    return false;
  })());
  const findings = [], unmeasured = [];
  for (const r of rows) {
    if (!r.fill || r.fill === 'none' || byFill.get(r.fill) > 1) { unmeasured.push(r.route); continue; }
    if (inked(r.fill)) continue;
    const said = P.texts.some(t => t.x > r.cx && t.y > r.cy - 3 && t.y < r.cy + T.panelRowMm && /not shown/i.test(t.text));
    if (!said) findings.push({ route: r.route, colour: r.fill });
  }
  if (!findings.length && unmeasured.length === rows.length) return { id, verdict: 'blind', why: 'every panel route shares its colour with another, so no line can be told apart', unmeasured };
  return { id, verdict: findings.length ? 'fail' : 'pass', rows: rows.length, findings, unmeasured };
}

/* A SHEET'S TITLE, read on both sheets (buses-data plan, fourth sample, 30 November
 * 2026). The plain-text test above leaves out anything larger than 6 mm, so a title
 * was never read: Tarleton and Hesketh Bank's "Buses within…" ran under the Services
 * heading, and its "Buses from… to nearby places" off the external sheet's right edge,
 * as did Thundridge and Wadesmill's and Winscombe and Sandford's, and all three passed.
 * A title is the sheet's large upright text; it must stay on the page and clear of
 * every other upright word. The rotated draft watermark is neither. */
const isTitle = (t) => !t.central && t.size > 6 && Math.abs(t.rot || 0) < 1 && t.text.trim();
function titleFindings(P, sheet) {
  if (!P) return [];
  const W = P.vb[2], H = P.vb[3], out = [];
  const words = P.texts.filter(t => !isTitle(t) && Math.abs(t.rot || 0) < 1 && t.text.trim()).map(t => ({ t, b: boxOf(t) }));
  for (const t of P.texts.filter(isTitle)) {
    const B = boxOf(t);
    const offPage = Math.max(-B.x0, B.x1 - W, -B.y0, B.y1 - H);
    if (offPage > T.clipSlackMm) { out.push({ sheet, text: t.text.trim(), why: `(the ${sheet} sheet's title) runs ${offPage.toFixed(1)} mm off the page` }); continue; }
    const hit = words.find(({ b: o }) => Math.min(B.x1, o.x1) - Math.max(B.x0, o.x0) > T.clipSlackMm && Math.min(B.y1, o.y1) - Math.max(B.y0, o.y0) > T.clipSlackMm);
    if (hit) out.push({ sheet, text: t.text.trim(), why: `(the ${sheet} sheet's title) runs into "${hit.t.text.trim()}"` });
  }
  return out;
}

function checkTextClipped(b) {
  const id = 'text-clipped';
  const P = b.internal;
  if (!P || !P.mapFrame) return { id, verdict: 'blind', why: 'no internal sheet with a map frame' };
  const F = P.mapFrame, W = P.vb[2], H = P.vb[3];
  const findings = [...titleFindings(P, 'internal'), ...titleFindings(b.external, 'external')];
  for (const t of P.texts) {
    if (!isPlainText(t)) continue;
    const B = boxOf(t);
    const offPage = Math.max(-B.x0, B.x1 - W, -B.y0, B.y1 - H);
    if (offPage > T.clipSlackMm) { findings.push({ text: t.text.trim(), why: `runs ${offPage.toFixed(1)} mm off the page` }); continue; }
    // Across the map frame: a label that starts inside it and runs out (or in), so the
    // clip cuts it ("to Workso") or it runs into the panel column.
    const inside = (x, y) => inRect(x, y, F);
    const corners = [[B.x0, B.y0], [B.x1, B.y0], [B.x0, B.y1], [B.x1, B.y1]].map(([x, y]) => inside(x, y));
    if (corners.some(Boolean) && !corners.every(Boolean)) {
      const out = Math.max(F.x0 - B.x0, B.x1 - F.x1, F.y0 - B.y0, B.y1 - F.y1);
      if (out > T.clipSlackMm && inside(t.x, t.y)) findings.push({ text: t.text.trim(), why: `crosses the map frame by ${out.toFixed(1)} mm` });
    }
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', findings };
}

/* EDGE CROWDING: the most map marks — badges, words, symbols — in any strip
 * edgeStripMm long and edgeDepthMm deep along the frame's inside edge. Eight of the
 * third sample's fifteen faulty sheets had labels and badges stacked at an edge,
 * where every route leaving that side puts an arrowhead, a badge row and a caption.
 * Over its 31 sheets as built, no usable sheet had more than 7 marks in such a
 * strip; Spennymoor had 10, Whiston 10, Yeadon 14, Wrecclesham 23. The line catches
 * the worst half of that fault, not all of it: Brimington, Essington, Great
 * Casterton and Lea (4 to 7) read as crowded and sit where usable sheets do too. */
function checkEdgeCrowd(b) {
  const id = 'edge-crowd';
  const P = b.internal;
  if (!P || !P.mapFrame) return { id, verdict: 'blind', why: 'no internal sheet with a map frame' };
  const F = P.mapFrame, pts = [];
  const inF = (x, y) => inRect(x, y, F);
  for (const c of P.circles) if (c.r >= 2.3 && inF(c.cx, c.cy)) pts.push([c.cx, c.cy]);
  for (const t of P.texts) if (isPlainText(t) && !t.afterPlate) { const [x, y] = quadCentre(t); if (inF(x, y)) pts.push([x, y]); }
  for (const i of P.icons) if (inF(i.cx, i.cy)) pts.push([i.cx, i.cy]);
  const L = T.edgeStripMm, D = T.edgeDepthMm, sides = ['top', 'bottom', 'left', 'right'];
  let worst = { n: 0 };
  for (let s = 0; s < 4; s++) {
    const span = s < 2 ? F.x1 - F.x0 : F.y1 - F.y0;
    for (let u = 0; u + L <= span + 4; u += 2) {
      const lo = (s < 2 ? F.x0 : F.y0) + u;
      let n = 0;
      for (const [x, y] of pts) {
        const along = s < 2 ? x : y, depth = [y - F.y0, F.y1 - y, x - F.x0, F.x1 - x][s];
        if (along >= lo && along < lo + L && depth >= 0 && depth < D) n++;
      }
      if (n > worst.n) worst = { n, side: sides[s], from: +lo.toFixed(0) };
    }
  }
  const fail = worst.n >= T.edgeCrowdMarks;
  return { id, verdict: fail ? 'fail' : 'pass', worst: worst.n,
    findings: fail ? [{ why: `${worst.n} marks in ${L} x ${D} mm at the ${worst.side} edge from ${worst.from} mm (the line is ${T.edgeCrowdMarks})` }] : [] };
}

/* Two numbered places shortened to the same words name nothing apart. An index row is drawn
 * without a halo; a map note's lines carry one, and a note placed under the index is not in it
 * (engine 1.2.12: Houghton Regis's two ending-route lines each wrapped onto "December 2026"). */
function checkIndexDuplicate(b) {
  const id = 'index-duplicate';
  const P = b.internal;
  if (!P || !P.mapFrame) return { id, verdict: 'blind', why: 'no internal sheet with a map frame' };
  const head = P.texts.find(t => /^Numbered on the map$/i.test(t.text.trim()));
  if (!head) return { id, verdict: 'pass', why: 'no numbered index on this sheet', rows: 0 };
  const rows = P.texts.filter(t => t.y > head.y && t.x >= head.x - 1 && !t.bold && !t.halo && t.size < 3.2 && !t.afterPlate).map(t => t.text.trim());
  const seen = new Map(), findings = [];
  for (const r of rows) { if (seen.has(r)) findings.push({ text: r }); seen.set(r, true); }
  return { id, verdict: findings.length ? 'fail' : 'pass', rows: rows.length, findings };
}

/* badge-off-arm (engine release 4, buses-data plan item 18). On the outside sheet every
 * badge says "this bus goes to the box at the end of my line". Badges used to stack
 * hubward with no limit, and on Kidlington's sheet the Oxford spoke's last three ran
 * through the hub: 700 under it, 800 and OX7 out on the Banbury arm, where they read as
 * buses to Banbury. Each spoke badge must lie between the hub and the box of a spoke that
 * carries its bus (routes.json external[]: `route`, or `routes` where several share one),
 * within armAcrossMm of that spoke's line, and clear of the hub box. A badge whose bus no
 * spoke names, or whose spoke's box is not found by name, is left to badge-no-panel. */
function hubOf(P) {
  const hubs = P.rects.filter(r => r.fill === '#111' && Math.abs((r.rx || 0) - 2.6) < 0.05);
  if (!hubs.length) return null;
  return hubs.reduce((m, r) => ((r.x1 - r.x0) * (r.y1 - r.y0) > (m.x1 - m.x0) * (m.y1 - m.y0) ? r : m));
}
function checkBadgeOffArm(b) {
  const id = 'badge-off-arm';
  if (!b.external) return { id, verdict: 'blind', why: 'no external.svg' };
  const ext = (b.routes && b.routes.external) || [];
  if (!ext.length) return { id, verdict: 'blind', why: 'routes.json has no external[] saying which spoke carries which bus' };
  const hub = hubOf(b.external);
  if (!hub) return { id, verdict: 'blind', why: 'no hub box found on the external sheet' };
  const X = externalParts(b.external);
  const H = [(hub.x0 + hub.x1) / 2, (hub.y0 + hub.y1) / 2];
  // Every box a spoke's name could be: "Ramsey" and "Ramsey (via Old Hurst)" both read
  // "ramsey" once the bracket goes (St Ives), and taking the first judged one spoke's
  // badge against the other's box.
  const boxesFor = label => X.boxes.filter(bx => normPlace(label) && normPlace(bx.name).startsWith(normPlace(label)));
  const findings = [];
  let checked = 0;
  for (const s of X.spokeBadges) {
    const arms = ext.filter(e => e.route === s.label || (Array.isArray(e.routes) && e.routes.includes(s.label)));
    const boxes = [...new Set(arms.flatMap(e => boxesFor(e.label)))];
    if (!boxes.length) continue;
    checked++;
    const badgeBox = { x0: s.cx - s.hw, y0: s.cy - s.r, x1: s.cx + s.hw, y1: s.cy + s.r };
    if (overlap(badgeBox, hub)) { findings.push({ badge: s.label, at: [+s.cx.toFixed(1), +s.cy.toFixed(1)], why: 'under the hub box' }); continue; }
    const on = boxes.some(bx => {
      const B = [(bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2], L = Math.hypot(B[0] - H[0], B[1] - H[1]) || 1;
      const u = [(B[0] - H[0]) / L, (B[1] - H[1]) / L], v = [s.cx - H[0], s.cy - H[1]];
      const along = v[0] * u[0] + v[1] * u[1], across = Math.abs(v[0] * u[1] - v[1] * u[0]);
      return along > 0 && along <= L && across <= T.armAcrossMm;
    });
    if (!on) findings.push({ badge: s.label, at: [+s.cx.toFixed(1), +s.cy.toFixed(1)],
      why: 'on no spoke that carries it (' + arms.map(e => e.label).join(', ') + ')' });
  }
  return { id, verdict: findings.length ? 'fail' : 'pass', checked, findings };
}

const CHECKS = [checkWrongArm, checkPanelNoSpoke, checkSpokeUnderPanel, checkBadgeNoPanel, checkAnchorOffFrame, checkEmptyExternal, checkInwardExit, checkEndCaption, checkCutOff, checkStraightLine,
  checkTextOverText, checkPanelUndrawn, checkTextClipped, checkIndexDuplicate, checkEdgeCrowd, checkBadgeOffArm];

/* Read one build folder and run every check. `opts.naptan` names the register. */
function checkBuild(dir, opts = {}) {
  const meta = readJson(dir, 'build-meta.json') || {};
  const reg = findRegister(dir, opts.naptan);
  const b = {
    dir,
    internal: readSheet(dir, 'internal'),
    external: readSheet(dir, 'external'),
    routes: readJson(dir, 'routes.json'),
    full: readJson(dir, 'routes_full_atco.json'),
    intown: readJson(dir, 'routes_intown_atco.json'),
    paths: (readJson(dir, 'routes_paths.json') || {}).routes || null,
    roads: readJson(dir, '_roads_osm.json'),
    ll: readJson(dir, 'atco2ll.json') || {},
    intownCfg: readJson(dir, 'intown_cfg.json'),
    rotationDeg: meta.sheet === 'internal' ? (+meta.rotationDeg || 0) : 0,
    register: reg ? openRegister(reg) : null,
  };
  const checks = CHECKS.map(c => c(b));
  const failed = checks.filter(c => c.verdict === 'fail').map(c => c.id);
  const blind = checks.filter(c => c.verdict === 'blind').map(c => c.id);
  return { dir: path.resolve(dir), register: reg, verdict: failed.length ? 'fail' : blind.length ? 'blind' : 'pass', failed, blind, checks };
}

function summaryLine(c) {
  if (c.verdict === 'blind') return `BLIND ${c.id}: ${c.why}`;
  if (c.verdict === 'pass') return `pass  ${c.id}`;
  const f = c.findings.map(x => {
    if (c.id === 'wrong-arm' && !x.arms.length) return `"${x.label}" points off the sheet, but ${x.how.replace(/^on-sheet: /, '')}`;
    if (c.id === 'wrong-arm') return `"${x.label}" printed at ${x.labelBearing}°, its arm${x.arms.length > 1 ? 's' : ''} ${x.arms.map(a => a.route + ' ' + a.bearing + '°').join(', ')} (${x.off}° off)`;
    if (c.id === 'end-caption') return `${x.route}'s "${x.label}" is at its ${x.side} end, but the journeys that go there leave by its ${x.leaves} end`;
    if (c.id === 'cut-off') return `${x.route}'s ${x.stops} stop${x.stops > 1 ? 's' : ''} in the frame ${x.stops > 1 ? 'are' : 'is'} cut off from the centre: the nearest is ${x.nearestKm} km away straight and ${x.byRoadKm === null ? 'not reachable' : x.byRoadKm + ' km'} by road`;
    if (c.id === 'straight-line') return `${x.route} is drawn as a straight line where no road was found (the longest join is ${x.longKm} km; ${x.offRoadKm} km in the frame runs beside no road)`;
    if (c.id === 'inward-exit') return `${x.route}'s "${x.label}" at ${x.bearing}° is on a road it only comes in by (nearest way out ${x.outKm === null ? 'none' : x.outKm + ' km'} off)`;
    if (c.id === 'panel-no-spoke') return `${x.route} "${x.panel}" reaches ${x.farKm} km and has no external spoke`;
    if (c.id === 'spoke-under-panel') return `${x.what} "${x.name}" at ${x.at} under the ${x.under}`;
    if (c.id === 'badge-no-panel') return `${x.sheet} badge ${x.badge} (x${x.times}) in no panel`;
    if (c.id === 'text-over-text') return `"${x.a}" printed over "${x.b}" at ${x.at}`;
    if (c.id === 'panel-undrawn') return `${x.route} is on the panel, draws no line inside the frame, and its row does not say "not shown"`;
    if (c.id === 'text-clipped') return `"${x.text}" ${x.why}`;
    if (c.id === 'index-duplicate') return `two numbered places both read "${x.text}"`;
    return x.why + (x.at ? ' at ' + x.at : '');
  });
  return `FAIL  ${c.id}: ${f.join('; ')}`;
}

function main() {
  const { parseArgs, die } = require('./cli');
  const a = parseArgs(process.argv.slice(2));
  const dir = a._[0];
  if (!dir || a.help) die('usage: node silent_faults.js <build folder> [--naptan <naptan.sqlite>] [--json] [--out <file>]');
  if (!fs.existsSync(path.join(dir, 'internal.svg')) && !fs.existsSync(path.join(dir, 'external.svg'))) die(`silent_faults.js: ${dir} holds neither internal.svg nor external.svg — not a build folder`);
  const res = checkBuild(dir, { naptan: typeof a.naptan === 'string' ? a.naptan : undefined });
  if (typeof a.out === 'string') fs.writeFileSync(a.out, JSON.stringify(res, null, 2) + '\n');
  if (a.json) process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  else {
    for (const c of res.checks) console.log(summaryLine(c));
    console.log(`silent faults: ${res.verdict.toUpperCase()}` + (res.failed.length ? ` (${res.failed.join(', ')})` : '') + (res.blind.length ? ` blind: ${res.blind.join(', ')}` : ''));
  }
  process.exit(res.verdict === 'fail' ? 1 : res.verdict === 'blind' ? 2 : 0);
}

if (require.main === module) main();
module.exports = { checkBuild, normPlace, destinationsOf, anchorOf, externalParts, internalPanel, T };
