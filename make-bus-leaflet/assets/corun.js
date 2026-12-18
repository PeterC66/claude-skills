'use strict';
/*
 * corun.js - which routes physically run beside which, segment by segment, in page
 * space (engine release 4, buses-data plan item 18).
 *
 * WHY THIS IS A MODULE. gen_internal.js has always worked this out inline, as MEMR,
 * to size the casing, pick the lane offsets and decide which badges a bundled family
 * shares. Plan item 18 needs the same answer BEFORE the sheet is drawn: the drafter
 * finds the routes that share a road (shared_families.js) at the end of S2, so that the
 * complexity gate can count them as the sheet will draw them. Peter judged the bundled
 * prototypes on families found from MEMR itself (Development Docs/bundling-prototypes_
 * 2026-12-18 in buses-data), so the finder must measure exactly what the generator
 * measures, and the only way two copies of a measurement cannot drift is to be one.
 * The code below is what gen_internal.js ran inline in engine 1.2.9, moved unchanged:
 * the test/corun.test.js fixtures check that every sheet draws to the same bytes.
 *
 * Exports:
 *   corunConfig(IR, DESIGN)       { CD, CA, RIBBON, RIBBON_W }: the lateral distance (mm)
 *                                 and the cosine of the bearing tolerance that make two
 *                                 segments one bundle, and whether design.laneRibbon is on
 *   foldRetraces(order, RPP, cfg, debug)
 *                                 under the ribbon key, fold each route's own return leg
 *                                 onto its out leg, IN PLACE (RPP[r].P is replaced);
 *                                 returns how many points moved
 *   coRunTable(order, RPP, cfg)   { SEG, MEMR, CORPAIRS }: every page-space segment of
 *                                 every route; MEMR[r][i] the routes co-running with
 *                                 route r's segment i (r included, in draw order); the
 *                                 near-parallel pairs lane_normals.js orients by
 */
const LN = require('./lane_normals.js');

function corunConfig(IR, DESIGN) {
  // Tunable via internalRoads.corridor{dist,angle}.
  const COR = (IR && IR.corridor) || {};
  const CD = COR.dist != null ? COR.dist : 2.4;                      // max lateral mm to co-bundle
  const CA = Math.cos((COR.angle != null ? COR.angle : 22) * Math.PI / 180); // max bearing deviation
  // design.laneRibbon — the ribbon-cable lane order (OA-176 4.21, 2026-09-04):
  // smoothed headings, short-beside-long pairing, 'continue' chain edges, an
  // alongside reference and mitred vertices, all in lane_normals.js and each
  // documented there. OPT-IN, absent ⇒ byte-identical, inert without the field.
  const RIBBON = (DESIGN || {}).laneRibbon === true && (DESIGN || {}).laneOrientation !== false;
  const RIBBON_W = 1.0;                                              // mm either side of a segment's midpoint
  return { CD, CA, RIBBON, RIBBON_W };
}

// ...and its second half (4.24, 2026-09-05): a route's own return leg is folded
// onto its out leg BEFORE anything reads the polyline, so a retrace is one line
// and has no second line to be a corridor neighbour of. lane_normals.js says why.
function foldRetraces(order, RPP, cfg, debug) {
  let FOLDED = 0;
  if (!cfg.RIBBON) return FOLDED;
  for (const r of order) { const o = RPP[r]; if (!o) continue;
    const f = LN.foldRetrace(o.P, { dist: cfg.CD, cosAngle: cfg.CA, w: cfg.RIBBON_W }); o.P = f.points; FOLDED += f.moved.length;
    if (debug) for (const m of f.moved) debug(r, m); }
  return FOLDED;
}

function coRunTable(order, RPP, cfg) {
  const { CD, CA, RIBBON, RIBBON_W } = cfg;
  const orderIdx = {}; order.forEach((r, k) => { orderIdx[r] = k; });
  const SEG = [];
  for (const r of order) { const o = RPP[r]; if (!o) continue; const Pp = o.P;
    const H = RIBBON ? LN.smoothHeadings(Pp, RIBBON_W) : null;
    for (let i = 0; i < Pp.length - 1; i++) { const a = Pp[i], b = Pp[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (L < 1e-6) continue;
      const [ux, uy] = H ? H[i] : [dx / L, dy / L];
      SEG.push({ r, i, ax: a[0], ay: a[1], ux, uy, L, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 }); } }
  const pSeg = (px, py, s) => { let t = (px - s.ax) * s.ux + (py - s.ay) * s.uy; if (t < 0) t = 0; else if (t > s.L) t = s.L;
    const cx = s.ax + s.ux * t, cy = s.ay + s.uy * t; return Math.hypot(px - cx, py - cy); };
  // MEMR = ROUTE-level membership (who physically co-runs here).
  //
  // CORPAIRS: the same near-parallel-and-overlapping pairs, kept as indices for
  // lane_normals.js's orientation field. Collected HERE because this loop
  // already runs the comparison over every pair of segments on the sheet, and
  // running it a second time in the module would double the most expensive pass
  // in the generator.
  //
  // The same-route skip moved from the top of the loop to just before set.add:
  // membership must still ignore a route co-running with itself, but ORIENTATION
  // must not — a reference route doubling back on itself is 104 of the 233
  // measured lane flips. Adding s.r to a set that already contains it is a
  // no-op, so MEMR is unchanged by the move.
  const MEMR = {}, CORPAIRS = [];
  for (let si = 0; si < SEG.length; si++) { const s = SEG[si]; const set = new Set([s.r]);
    for (let ui = 0; ui < SEG.length; ui++) { if (ui === si) continue; const u = SEG[ui];
      if (Math.abs(s.ux * u.ux + s.uy * u.uy) < CA) continue;             // not near-parallel
      if (pSeg(s.mx, s.my, u) > CD || pSeg(u.mx, u.my, s) > CD) {         // a mid far from the other
        // the reciprocal midpoint test cannot pair a short segment with a long
        // one (lane_normals.js, liesAlongside); under the ribbon key a segment
        // lying wholly beside the other still pairs
        if (!RIBBON || !(LN.liesAlongside(s, u, CD) || LN.liesAlongside(u, s, CD))) continue; }
      if (ui > si) CORPAIRS.push([si, ui]);                               // each pair once
      if (u.r === s.r) continue;
      set.add(u.r); }
    const here = [...set].sort((x, y) => orderIdx[x] - orderIdx[y]);
    (MEMR[s.r] = MEMR[s.r] || {})[s.i] = here; }
  return { SEG, MEMR, CORPAIRS, orderIdx };
}

module.exports = { corunConfig, foldRetraces, coRunTable };
