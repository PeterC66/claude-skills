#!/usr/bin/env node
'use strict';
/*
 * shared_families.js - find the different routes that share a road, so the sheet can
 * draw each such family as one ribbon of touching lines in the routes' own colours
 * (internalCorridors style "parallel"). Engine release 4, buses-data plan item 18.
 *
 * WHAT PETER JUDGED. On 18 December 2026 eleven places were drawn four ways (today, the
 * grey trunk, alternate, parallel) and Peter chose parallel. The families on those
 * sheets were found by this rule over gen_internal.js's own co-running table (MEMR), and
 * nobody chose them: buses-data Development Docs/bundling-prototypes_2026-12-18/. This
 * file is that rule moved into the engine, measuring with corun.js, which is the code
 * gen_internal.js measures with, over the frame sheet_frame.js says the sheet is drawn in.
 *
 * THE RULE. Only what the frame shows counts: a segment counts when its midpoint is
 * inside the frame. A UNIT is a route, or a variant family the drafter has already
 * made one line (12 and N12). Two units co-run over S mm, the SHORTER of the two shared
 * lengths as each measures it (a short shuttle and the long trunk it touches do not get
 * to call the trunk's length shared). A pair qualifies when S >= MIN_MM and
 * S >= MIN_FRAC of the shorter unit's length in the frame. Families grow by COMPLETE
 * linkage, strongest pair first, up to CAP units: every pair inside a family must
 * qualify, because a chain of pairwise overlaps (A with B on one road, B with C on
 * another) is not one road.
 *
 * NEVER TWO MODES. A tram and a bus are not one ribbon even where the tramway runs
 * down the road (Cleveleys' Tram and 1 were bundled on the prototype sheets): they stop
 * at different stops and are bought differently. Units of different GTFS route types
 * are never paired, and a unit whose type is not known pairs with nothing.
 *
 * Exports:
 *   findFamilies({ table, units, modes })   { families, inFrameMm, pairs }
 *       table   coRunTable()'s MEMR plus a per-segment in-frame flag: {r: [{i, L, f, w}]}
 *       units   {route: unit lead} for variant members; a route absent is its own unit
 *       modes   {route: GTFS route_type}; absent or null = unknown
 *   tableFor({ dir, frame, order })          the table above, for an S2 folder and a
 *                                            routes.json-shaped frame (draft_town.py's
 *                                            _frame.json), or null when no frame
 *
 * CLI (draft_town.py runs it at the end of S2, before the complexity gate):
 *   node shared_families.js --dir <S2 folder> --frame <_frame.json> --input <in.json> [--json]
 *   <in.json> = { "order": [routes in draw order, variant members left out],
 *                 "variants": {lead: [members]}, "modes": {route: route_type} }
 *   Prints { families: [[unit, ...], ...], inFrameMm: {unit: mm}, pairs: [...] }.
 */
const fs = require('fs');
const path = require('path');
const CRN = require('./corun.js');
const { internalFrame } = require('./sheet_frame.js');
const { internalRoadsConfig } = require('./internal_roads_config.js');

const MIN_MM = 25.0, MIN_FRAC = 0.35, CAP = 4;

// Python's str ordering, which the prototype's sort used to break ties: code points.
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function findFamilies({ table, units, modes }) {
  const unit = r => (units && units[r]) || r;
  const modeOf = u => (modes && modes[u] != null && modes[u] !== '') ? String(modes[u]) : null;
  const inlen = new Map(), shared = new Map();
  for (const r of Object.keys(table)) {
    const u = unit(r);
    for (const s of table[r]) {
      if (!s.f) continue;
      inlen.set(u, (inlen.get(u) || 0) + s.L);
      for (const w of new Set(s.w.map(unit))) {
        if (w === u) continue;
        const k = u + '\u0000' + w;
        shared.set(k, (shared.get(k) || 0) + s.L);
      }
    }
  }
  // Longest in the frame first (a stable sort, as Python's is): the natural lead.
  const order = [...inlen.keys()];
  const us = order.map((u, k) => [u, k]).sort((a, b) => (inlen.get(b[0]) - inlen.get(a[0])) || (a[1] - b[1])).map(x => x[0]);
  const sh = (a, b) => shared.get(a + '\u0000' + b) || 0;
  const co = (a, b) => {
    const ma = modeOf(a), mb = modeOf(b);
    if (ma === null || mb === null || ma !== mb) return 0;      // never two modes, never an unknown
    const s = Math.min(sh(a, b), sh(b, a));
    return (s >= MIN_MM && s >= MIN_FRAC * Math.min(inlen.get(a), inlen.get(b))) ? s : 0;
  };
  const pairs = [];
  for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) pairs.push([co(us[i], us[j]), us[i], us[j]]);
  // sorted(..., reverse=True) on (s, a, b): strongest first, ties by name, descending
  pairs.sort((p, q) => (q[0] - p[0]) || cmp(q[1], p[1]) || cmp(q[2], p[2]));
  const fam = new Map(us.map(u => [u, [u]]));
  for (const [s, a, b] of pairs) {
    if (!s) break;
    const fa = fam.get(a), fb = fam.get(b);
    if (fa === fb || fa.length + fb.length > CAP) continue;
    if (fa.every(x => fb.every(y => co(x, y)))) {
      const merged = fa.concat(fb);
      for (const x of merged) fam.set(x, merged);
    }
  }
  const families = [], seen = new Set();
  for (const u of us) {
    const g = fam.get(u);
    if (g.length > 1 && !seen.has(g)) { seen.add(g); families.push(g.slice()); }
  }
  const inFrameMm = {};
  for (const u of us) inFrameMm[u] = Math.round(inlen.get(u) * 10) / 10;
  return {
    families, inFrameMm,
    pairs: pairs.filter(p => p[0]).map(([s, a, b]) => ({ a, b, sharedMm: Math.round(s * 10) / 10 })),
    rule: { minMm: MIN_MM, minFrac: MIN_FRAC, cap: CAP },
  };
}

// The co-running table for an S2 folder, measured as gen_internal.js will measure it.
function tableFor({ dir, frame, order }) {
  const fr = internalFrame({ RJ: frame, dir });
  if (!fr) return null;
  const RP = JSON.parse(fs.readFileSync(path.join(dir, 'routes_paths.json'), 'utf8'));
  const RPP = {};
  for (const r of order) { const e = (RP.routes || {})[r]; if (!e || !e.pts || e.pts.length < 2) continue;
    RPP[r] = { P: e.pts.map(ll => fr.XY(ll)), E: e.edges || [] }; }
  const cfg = CRN.corunConfig(internalRoadsConfig(frame), frame.design || {});
  CRN.foldRetraces(order, RPP, cfg, null);
  const { SEG, MEMR } = CRN.coRunTable(order, RPP, cfg);
  const inF = p => p[0] >= fr.MX0 && p[0] <= fr.MX1 && p[1] >= fr.MY0 && p[1] <= fr.MY1;
  const T = {};
  for (const s of SEG) (T[s.r] = T[s.r] || []).push({ i: s.i, L: s.L, f: inF([s.mx, s.my]) ? 1 : 0, w: MEMR[s.r][s.i].filter(x => x !== s.r) });
  return T;
}

function main() {
  const args = process.argv.slice(2);
  const opt = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
  const dir = opt('dir'), frameFile = opt('frame'), inputFile = opt('input');
  if (!dir || !frameFile || !inputFile) { console.error('usage: shared_families.js --dir <S2> --frame <frame.json> --input <in.json> [--json]'); process.exit(2); }
  const frame = JSON.parse(fs.readFileSync(frameFile, 'utf8'));
  const input = JSON.parse(fs.readFileSync(inputFile, 'utf8'));
  const units = {};
  for (const [lead, ms] of Object.entries(input.variants || {})) for (const m of ms) units[m] = lead;
  const order = (input.order || []).filter(r => !units[r]);
  const table = tableFor({ dir, frame, order });
  if (!table) { console.error('shared_families: the frame could not be worked out in ' + dir); process.exit(1); }
  const out = findFamilies({ table, units, modes: input.modes || {} });
  if (args.includes('--json')) process.stdout.write(JSON.stringify(out) + '\n');
  else for (const g of out.families) console.log(g.join(' + '));
}

if (require.main === module) main();
module.exports = { findFamilies, tableFor, MIN_MM, MIN_FRAC, CAP };
