// S2 asset: map-match each bus route's stop chain onto the OSM road graph
// -> routes_paths.json (road-following polyline per route).
// Part of the internalRoads drawing model. Generic for any town.
//
// Method: build a node graph from roads_geo.json (pull_roads.js), snap each
// route's CANONICAL-direction full-chain stops (within bbox) to the nearest
// graph node, shortest-path (Dijkstra) between consecutive stops, concatenate.
// The displayed (in-town) stops are then PROJECTED onto the matched polyline,
// so one clean line per route carries all its stop ticks (the in-town chains
// merge both travel directions and would zigzag if drawn directly).
//
// THAT LAST SENTENCE IS THE ASSUMPTION, and match_cfg.json's `viaChain` is the
// escape hatch for the routes it is false about — see the block above
// PROJ_WARN_M and the `viaChain` note beside MCFG.
//
// Sanity: a leg whose road path exceeds max(2.5 x crow-fly, crow + 0.6 km)
// falls back to a straight chord and is reported. (Generous on purpose:
// winding estate roads legitimately run 2-3.5x crow-fly between close stops —
// St Ives' Constable Road taught us that.) One-way restrictions are
// IGNORED on purpose (schematic map wants the corridor; bus gates/loops would
// otherwise force visual detours); service roads are length-penalised x1.6.
//
// Run from the town's S2 dir:  node match_routes.js
// Needs: roads_geo.json, atco2ll.json, routes_full_atco.json,
//        routes_intown_atco.json (the drawn subset).
// Reads journey_weights.json when S2 step 3b wrote one: the canonical chain loses
// the stops it lists as `drop` for that direction, so the LINE follows the pattern
// most journeys run, as the ticks already do (buses-data OA-452; journey_drop.js).
// Output: routes_paths.json {
//   routes: { r: { pts:[[lat,lon]..], edges:[key|null per segment],
//                  stopT:{ATCO:{i,t,d}}, fallbacks:[{from,to,why}] } },
//   edgeWay: { "nodeA|nodeB": {way,name,highway} } }
const fs = require('fs');
const { loadJourneyDrops } = require('./journey_drop');
const { aimsFor } = require('./reach_toward');
function main() {   // OA-344: the body is guarded, not re-indented — see test/asset_load.test.js
const DIR = process.env.LEAFLET_DIR || process.cwd();
const SNAP_M = 120, SERVICE_PEN = 1.6, LIVING_PEN = 1.3;
// A road closed to buses (pull_roads.js `noBus`) is a last resort, not a wall: OSM is
// sometimes wrong about a bus gate, and a wall would turn that leg into a straight chord.
const NOBUS_PEN = 20;
// A leg that skips stops outside the box is a GAP where going by those stops is this much
// longer than the join; under it the join is the same road (one stop just off the box).
const GAP_KM = 2;
/* HOW FAR A PROJECTED TICK MAY SIT FROM ITS OWN LINE BEFORE THE BUILD SAYS SO.
 *
 * The projection above is deliberate and it rests on an assumption the header does
 * not state: that a route's two travel directions run along the SAME streets, so a
 * stop on the other side of the road projects onto the line a few metres away. Where
 * that holds, this is exactly right. Where a route runs a ONE-WAY LOOP through
 * different streets, it is meaningless — and nothing said so, because a leg that
 * routes cleanly through the vias it was given produces `fallbacks: []` whatever the
 * ticks then do.
 *
 * Ramsey is the case that found it (OA-175, from the first genuine public report).
 * The X31 and the 32 are built from a canonical direction covering 6 of their 16
 * in-town stops; the other ten project onto the ends of that line between 544 m and
 * 3,564 m from where they are, so the sheet shows no bus at all from Ramsey to Bury
 * or Upwood. `fallbacks` was empty and every gate was green.
 *
 * MEASURED OVER ALL 81 DRAWN ROUTES IN THE ESTATE, 2026-08-30, because the obvious
 * instrument is the wrong one. "A stop the built chain does not contain" sounds
 * exact and fires on 69 of the 81 — it is the NORMAL case, since the in-town chain
 * merges both directions by design. Distance is the instrument, and the worst
 * projection per route ranks: 3564, 3564, 1477, 444, 444, 264, 226, 226, 182, 176,
 * 176, 165, 154 x4, 150, 146, 108, 96, 81, 81, 68, 67 x4, 65, 60, 60, then a long
 * tail under 50. The one real gap is 264 -> 444, so the threshold sits at 350: a
 * factor of 1.33 above the highest thing it ignores and 1.27 below the lowest thing
 * it names, rather than butted against either. Five routes report on the first run —
 * Ramsey 32 and X31, Huntingdon 66, March 32 and X32 — which is a list somebody will
 * read. Thirty would not have been.
 *
 * It is a WARNING and not a refusal on purpose. A sheet with one tick 400 m out is
 * worth looking at; it is not worth refusing to draw, and a gate that blocks a build
 * over a drawing imprecision is one that gets an override rather than a fix.
 */
const PROJ_WARN_M = +(process.env.MATCH_PROJ_WARN_M || 350);

const RG = JSON.parse(fs.readFileSync(DIR + '/roads_geo.json', 'utf8'));
const atco2ll = JSON.parse(fs.readFileSync(DIR + '/atco2ll.json', 'utf8'));
const FULL = JSON.parse(fs.readFileSync(DIR + '/routes_full_atco.json', 'utf8'));
const INTOWN = JSON.parse(fs.readFileSync(DIR + '/routes_intown_atco.json', 'utf8'));
// optional match_cfg.json: { viaPrefixes:{route:[ATCO prefixes]}, viaExclude:{route:[ATCOs]},
//                              viaChain:{route:'canonical'|'intown'}, edgeSnap:true }
// edgeSnap lets a stop that is too far from any road NODE snap to the road EDGE —
// see the EDGE SNAP note beside snap() below.
// viaPrefixes restricts a route's via stops to the listed prefixes — use it to
// drop variant-journey detours baked into the canonical chain (e.g. St Ives 9's
// Hilton/Elsworth village loop) so the drawn line follows the MAIN journey.
//
// viaChain names WHICH CHAIN the polyline is built from, per route, and it exists
// for the one-way loop (OA-193). 'canonical' is the default and the historic
// behaviour: the first direction of the first sub-service. 'intown' builds the line
// from the route's own DISPLAYED chain instead — the same list the ticks come from,
// which merges both travel directions in visiting order. It is opt-in per route
// because it is the wrong answer for an ordinary there-and-back route: that chain
// doubles back on itself, so the line is drawn twice over the same road for no
// reader's benefit. It is the RIGHT answer where the two directions run down
// different streets, because the line and the ticks then come from one source and
// the projection below has nothing left to get wrong.
//
// MEASURED ON RAMSEY, 2026-08-31, worst projected tick per route:
//   canonical (today)         X31 3564 m   32 3564 m
//   best-covering direction   X31 3442 m   32 3442 m   <- OA-193's obvious fix, and it fails
//   intown                    X31   19 m   32   19 m
// The middle row is why this is a config lever rather than a new default: picking a
// better single direction is still picking one, and one direction cannot describe a
// loop. Read the 350 m warning below for the list of routes worth setting it on.
const MCFG = (function(){ try{ return JSON.parse(fs.readFileSync(DIR + '/match_cfg.json','utf8')); }catch(e){ return {}; } })();
const jwDrop = loadJourneyDrops(DIR);
const [BS, BW, BN, BE] = RG.bbox;
const inBbox = ll => ll[0] >= BS && ll[0] <= BN && ll[1] >= BW && ll[1] <= BE;

// ---- graph ----------------------------------------------------------------
const k0 = Math.cos(((BS + BN) / 2) * Math.PI / 180);
const kmLL = (a, b) => Math.hypot((a[0] - b[0]) * 111.32, (a[1] - b[1]) * 111.32 * k0);
const nodeLL = new Map();            // nodeId -> [lat,lon]
const adj = new Map();               // nodeId -> [{to,cost,key}]
const edgeWay = {};                  // "a|b" -> {way,name,highway}
const ekey = (a, b) => a < b ? a + '|' + b : b + '|' + a;
// A closed way a stop stands on is open after all: the timetable says buses call there. The
// stop's snapped node decides, and only when every way through that node is closed.
const nodeWays = new Map();
for (const w of RG.ways) if (w.tags.noBus) for (const n of w.nodes) nodeWays.set(n, []);
if (nodeWays.size) for (const w of RG.ways) for (const n of w.nodes) if (nodeWays.has(n)) nodeWays.get(n).push(w);
const reopened = new Set();
if (nodeWays.size) {
  const calls = new Set();
  for (const r in INTOWN) for (const d of [...((FULL[r] || {}).canonical || []), ...((FULL[r] || {}).directions || [])]) for (const a of d.stops) calls.add(a);
  for (const a of calls) {
    const ll = atco2ll[a]; if (!ll || !inBbox(ll)) continue;
    let best = null, bd = SNAP_M / 1000;
    for (const w of RG.ways) for (let i = 0; i < w.nodes.length; i++) { const d = kmLL(ll, w.geometry[i]); if (d < bd) { bd = d; best = w.nodes[i]; } }
    const ws = best != null && nodeWays.get(best);
    if (ws && ws.every(w => w.tags.noBus)) for (const w of ws) reopened.add(w.id);
  }
}
for (const w of RG.ways) {
  const pen = w.tags.highway === 'service' ? SERVICE_PEN
    : w.tags.highway === 'living_street' ? LIVING_PEN : 1;
  for (let i = 0; i < w.nodes.length; i++) nodeLL.set(w.nodes[i], w.geometry[i]);
  for (let i = 0; i < w.nodes.length - 1; i++) {
    const a = w.nodes[i], b = w.nodes[i + 1];
    const raw = kmLL(w.geometry[i], w.geometry[i + 1]) * pen;
    const d = w.tags.noBus && !reopened.has(w.id) ? raw * NOBUS_PEN : raw;
    if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push({ to: b, cost: d, raw, key: ekey(a, b) });
    adj.get(b).push({ to: a, cost: d, raw, key: ekey(a, b) });
    const k = ekey(a, b);
    if (!edgeWay[k]) edgeWay[k] = { way: w.id, name: w.tags.name || null, highway: w.tags.highway };
  }
}
// spatial grid for snapping
const CELL = 0.004;
const grid = new Map();
for (const [id, ll] of nodeLL) {
  const gk = Math.floor(ll[0] / CELL) + ':' + Math.floor(ll[1] / CELL);
  if (!grid.has(gk)) grid.set(gk, []); grid.get(gk).push(id);
}
function snap(ll) {
  const gi = Math.floor(ll[0] / CELL), gj = Math.floor(ll[1] / CELL);
  let best = null, bd = 1e9;
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
    for (const id of (grid.get((gi + di) + ':' + (gj + dj)) || [])) {
      const d = kmLL(ll, nodeLL.get(id));
      if (d < bd) { bd = d; best = id; }
    }
  }
  return (best != null && bd * 1000 <= SNAP_M) ? best : null;
}
// EDGE SNAP, opt-in with match_cfg.json "edgeSnap": true (buses-data OA-416, 2026-09-24).
// snap() above looks only at NODES, so a stop beside a long straight road with few
// nodes fails it even when it sits on the kerb, and its leg falls back to a straight
// chord. Whittlesey's X32 was drawn across the fields from Coates to March that way:
// Grandford Drove (0500FMARC016) is 128 m from the nearest node of the A141 and a few
// metres from the road itself. With edgeSnap on, a stop that fails the node snap but
// lies within SNAP_M of an EDGE gets a virtual node on that edge, and the edge is split
// in two for every route, so they all keep one corridor key along it. A stop that
// snapped before snaps exactly as before, and with the key absent nothing below runs,
// so no committed map's routes_paths.json moves because this exists.
// Virtual nodes take NEGATIVE ids: OSM ids are positive, and gen_internal.js and
// diagram_internal.js order an edge's two ends by comparing them as numbers.
const EDGE_SNAP = MCFG.edgeSnap === true;
const vnodeOf = new Map();           // ATCO -> virtual node id
const edgeSnaps = [];                // what was split, for the log and the output
function splitNearestEdge(a, ll) {
  const px = ll[1] * k0, py = ll[0];
  let best = null;
  const seen = new Set();
  for (const [u, list] of adj) for (const e of list) {
    if (seen.has(e.key)) continue; seen.add(e.key);
    const A = nodeLL.get(u), B = nodeLL.get(e.to);
    const ax = A[1] * k0, ay = A[0], bx = B[1] * k0, by = B[0];
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
    if (!L2) continue;
    const t = ((px - ax) * vx + (py - ay) * vy) / L2;
    if (t <= 0 || t >= 1) continue;                   // an end is a node, and the node snap already failed
    const d = Math.hypot(px - (ax + vx * t), py - (ay + vy * t)) * 111.32;
    if (!best || d < best.d) best = { u, w: e.to, key: e.key, t, d };
  }
  if (!best || best.d * 1000 > SNAP_M) return null;
  const A = nodeLL.get(best.u), B = nodeLL.get(best.w);
  const v = -(vnodeOf.size + 1);
  nodeLL.set(v, [A[0] + (B[0] - A[0]) * best.t, A[1] + (B[1] - A[1]) * best.t]);
  const full = adj.get(best.u).find(e => e.to === best.w);
  const pen = full.cost / (kmLL(A, B) || 1e-9), rawPen = full.raw / (kmLL(A, B) || 1e-9);
  const way = edgeWay[best.key];
  adj.set(best.u, adj.get(best.u).filter(e => e.to !== best.w));
  adj.set(best.w, adj.get(best.w).filter(e => e.to !== best.u));
  adj.set(v, []);
  for (const n of [best.u, best.w]) {
    const c = kmLL(nodeLL.get(v), nodeLL.get(n)) * pen, k = ekey(v, n);
    const raw = kmLL(nodeLL.get(v), nodeLL.get(n)) * rawPen;
    adj.get(v).push({ to: n, cost: c, raw, key: k });
    adj.get(n).push({ to: v, cost: c, raw, key: k });
    edgeWay[k] = way;
  }
  vnodeOf.set(a, v);
  edgeSnaps.push({ stop: a, m: +(best.d * 1000).toFixed(1), way: way ? way.way : null, name: way ? way.name : null });
  return v;
}
if (EDGE_SNAP) {
  // every stop any drawn route could use, split BEFORE matching so the routes agree
  const want = new Set();
  for (const r in INTOWN) {
    const full = FULL[r]; if (!full) continue;
    for (const d of [...(full.canonical || []), ...(full.directions || [])]) for (const a of (d.stops || [])) want.add(a);
    for (const a of INTOWN[r]) want.add(a);
  }
  for (const a of [...want].sort()) {
    const ll = atco2ll[a];
    if (!ll || !inBbox(ll) || snap(ll) != null) continue;
    splitNearestEdge(a, ll);
  }
  console.log('edgeSnap: ' + edgeSnaps.length + ' stop(s) snapped to a road edge'
    + (edgeSnaps.length ? ' — ' + edgeSnaps.map(s => s.stop + ' ' + s.m + ' m on ' + (s.name || 'way ' + s.way)).join('; ') : ''));
}
const snapStop = a => vnodeOf.get(a) ?? snap(atco2ll[a]);
// reachToward's target: the graph node nearest an aim point, with no 120 m limit —
// the point is a bearing, not a stop, and any road near it will do as a place to aim.
function nearestNode(ll) {
  let best = null, bd = 1e18;
  for (const [id, p] of nodeLL) { const d = kmLL(ll, p); if (d < bd) { bd = d; best = id; } }
  return best;
}
const reachLog = [];
// binary-heap Dijkstra with early exit. `w` is the weight read: 'cost', or 'raw' to ignore
// closures. With no `dst` it runs to the end and returns { dist, prev }.
function dijkstra(src, dst, w = 'cost') {
  if (src === dst) return [src];
  const dist = new Map(), prev = new Map();
  const heap = [[0, src]]; dist.set(src, 0);
  const up = (i) => { while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const down = (i) => { for (;;) { let m = i; const l = 2 * i + 1, r = l + 1; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } };
  while (heap.length) {
    const [d, u] = heap[0];
    const last = heap.pop(); if (heap.length) { heap[0] = last; down(0); }
    if (u === dst) break;
    if (d > (dist.get(u) ?? 1e18)) continue;
    for (const e of (adj.get(u) || [])) {
      const nd = d + e[w];
      if (nd < (dist.get(e.to) ?? 1e18)) { dist.set(e.to, nd); prev.set(e.to, u); heap.push([nd, e.to]); up(heap.length - 1); }
    }
  }
  if (dst === undefined) return { dist, prev };
  if (!prev.has(dst)) return null;
  const path = [dst]; let u = dst;
  while (u !== src) { u = prev.get(u); path.push(u); }
  return path.reverse();
}

const pathKm = p => { let s = 0; for (let j = 0; j < p.length - 1; j++) s += kmLL(nodeLL.get(p[j]), nodeLL.get(p[j + 1])); return s; };
// The road out of the box from node `n` toward a stop beyond it: of the nodes at or past the
// box's edge, the one with the least road to it plus crow-fly on from it (x1.3, a road's usual
// wander). null when no road reaches the edge.
const EDGE_KM = 0.1;
function wayOut(n, ll) {
  const { dist, prev } = dijkstra(n);
  let best = null, bd = 1e18;
  for (const [id, d] of dist) {
    const p = nodeLL.get(id);
    const in_ = Math.min((p[0] - BS) * 111.32, (BN - p[0]) * 111.32, (p[1] - BW) * 111.32 * k0, (BE - p[1]) * 111.32 * k0);
    if (in_ > EDGE_KM) continue;
    const t = d + 1.3 * kmLL(p, ll);
    if (t < bd) { bd = t; best = id; }
  }
  if (best == null) return null;
  const path = [best]; while (path[path.length - 1] !== n) path.push(prev.get(path[path.length - 1]));
  return path.reverse();
}

// ---- match each drawn route ------------------------------------------------
const OUT = { routes: {}, edgeWay: {} };
// Stop names, for the warning below only — a bare ATCO code in a build warning is a
// number somebody has to look up before they can tell whether it matters. Absent on a
// place build, so the code is the fallback rather than a crash.
const NAME = (() => {
  try { return JSON.parse(fs.readFileSync(DIR + '/atco2name.json', 'utf8')); }
  catch (e) { return {}; }
})();
const farReport = [];
for (const r in INTOWN) {
  // Explicit no-line list: a service that only touches the town at one stop
  // (e.g. St Neots 69 = Eynesbury Tesco stop only, then a long non-stop run) or
  // an express with no in-town street presence should appear in the Services
  // panel but draw NO route line. match_routes normally auto-skips these when
  // they have <2 in-bbox stops, but a bbox that grew for a neighbour's
  // reachExtend can re-enable them — skipRoutes keeps them off regardless.
  if ((MCFG.skipRoutes || []).includes(r)) { console.log(r + ': in skipRoutes, no line drawn'); continue; }
  const full = FULL[r];
  let can = (full && ((full.canonical && full.canonical[0]) || full.directions[0])) || null;
  if (!can) { console.log(r + ': no full chain, skipped'); continue; }
  // A FIRST DIRECTION THAT NEVER REACHES THE TOWN (buses-data plan, the fifth sample,
  // 1 December). The line is built from the first canonical direction, and Washford's
  // 28 lists a Taunton to Bishops Lydeard short working first, which never comes within
  // 17 km: "<2 in-bbox stops, skipped", and a route calling 90 m from the centre was
  // "not shown on this map". Only where the first direction would draw NOTHING is
  // another taken -- the one with most stops in the box -- so a route drawn today
  // keeps exactly the line it has.
  const inBoxCount = d => (d && d.stops || []).filter(a => atco2ll[a] && inBbox(atco2ll[a])).length;
  if (inBoxCount(can) < 2) {
    const alt = [...(full.canonical || []), ...(full.directions || [])]
      .reduce((b, d) => (inBoxCount(d) > inBoxCount(b) ? d : b), can);
    if (alt !== can && inBoxCount(alt) >= 2) {
      const dirs = [...(full.canonical || []), ...(full.directions || [])];
      console.log(r + ': first direction (to ' + (can.name || '?') + ') has ' + inBoxCount(can) + ' stop(s) in the box; drawn from direction ' + (dirs.indexOf(alt) + 1) + ' (to ' + (alt.name || '?') + ', ' + inBoxCount(alt) + ' in the box)');
      can = alt;
    }
  }
  // WHICH CHAIN THIS LINE IS BUILT FROM — see the viaChain note beside MCFG.
  // The default is `can`, and a route with no viaChain entry takes exactly the path
  // it always took, so no committed sheet moves because this option exists.
  const VC = (MCFG.viaChain || {})[r] || 'canonical';
  const chain = VC === 'intown' ? (INTOWN[r] || []) : can.stops;
  if (VC === 'intown' && chain.length < 2) console.error('match_routes: ' + r + ' — viaChain "intown" but its displayed chain has ' + chain.length + ' stop(s); falling back to the canonical direction.');
  let vias = (VC === 'intown' && chain.length >= 2 ? chain : can.stops).filter(a => atco2ll[a] && inBbox(atco2ll[a]));
  // journey_weights.json: the canonical direction's minority stops come off the line
  // (OA-452). Not under viaChain "intown", whose chain derive_intown already weighed.
  if (!(VC === 'intown' && chain.length >= 2)) {
    const jd = jwDrop(r, can.name);
    if (jd.size) { const n0 = vias.length; vias = vias.filter(a => !jd.has(a)); if (vias.length < n0) console.error('match_routes: ' + r + ' — ' + (n0 - vias.length) + ' minority stop(s) off the line (journey_weights.json, ' + can.name + ')'); }
  }
  const vp = (MCFG.viaPrefixes || {})[r];
  if (vp) vias = vias.filter(a => vp.some(p => a.startsWith(p)));
  const vx = (MCFG.viaExclude || {})[r];
  if (vx) vias = vias.filter(a => !vx.includes(a));
  // circular route (drawn chain closes on itself): close the matched loop too
  const it = INTOWN[r];
  let closedLoop = false;
  if (it.length > 2 && it[0] === it[it.length - 1] && vias.length > 2) {
    closedLoop = true;
    if (vias[0] !== vias[vias.length - 1]) vias = vias.concat([vias[0]]);
  }
  if (vias.length < 2) { console.log(r + ': <2 in-bbox stops, skipped'); continue; }

  const snapped = vias.map(a => ({ a, n: snapStop(a) }));
  // The stops this line passes OUTSIDE the box between two it is drawn through, by the index
  // of the first. Taken off the same filtered chain, so a loop a config excludes is no gap.
  const skipped = i => {
    if (VC === 'intown') return [];
    const s = can.stops, a = s.indexOf(vias[i]), b = s.indexOf(vias[i + 1], a + 1);
    if (a < 0 || b < 0) return [];
    const drop = jwDrop(r, can.name);
    return s.slice(a + 1, b).filter(x => atco2ll[x] && !inBbox(atco2ll[x]) && !drop.has(x)
      && (!vp || vp.some(p => x.startsWith(p))) && !(vx && vx.includes(x)));
  };
  const gaps = [];
  const pts = [], edges = [], fallbacks = [];
  const push = (ll) => { const p = pts[pts.length - 1]; if (!p || p[0] !== ll[0] || p[1] !== ll[1]) return pts.push(ll); return pts.length; };
  push(snapped[0].n != null ? nodeLL.get(snapped[0].n) : atco2ll[snapped[0].a]);
  const follow = path => {
    for (let j = 1; j < path.length; j++) {
      const n = push(nodeLL.get(path[j]));
      // ordered token "from>to" — gen_internal derives the canonical corridor
      // key AND the traversal direction (for consistent lane sides) from it
      edges[n - 2] = path[j - 1] + '>' + path[j];
      const ck = ekey(path[j - 1], path[j]);
      OUT.edgeWay[ck] = edgeWay[ck];
    }
  };
  for (let i = 0; i < snapped.length - 1; i++) {
    const A = snapped[i], B = snapped[i + 1];
    const crow = kmLL(atco2ll[A.a], atco2ll[B.a]);
    let path = (A.n != null && B.n != null) ? dijkstra(A.n, B.n) : null;
    // Going round a closed road is only believed while it is a believable detour.
    if (path && path.length >= 2 && pathKm(path) > Math.max(2.5 * crow, crow + 0.6)) path = dijkstra(A.n, B.n, 'raw');
    // A GAP: the bus leaves the box here and comes back, so no bus makes this hop and the
    // shortest road between its ends is an invention (St Ives' 9 down Low Road, engine
    // 1.2.20). Draw the road out toward the next stop and the road in from the last one,
    // joined beyond the box's edge, off the sheet.
    const out = path && path.length >= 2 ? skipped(i) : [];
    if (out.length) {
      const via = [A.a, ...out, B.a].reduce((s, a, j, l) => j ? s + kmLL(atco2ll[l[j - 1]], atco2ll[a]) : 0, 0);
      if (via > pathKm(path) + GAP_KM) {
        const go = wayOut(A.n, atco2ll[out[0]]), back = wayOut(B.n, atco2ll[out[out.length - 1]]);
        if (go && back) {
          follow(go);
          // by way of the stops it calls at out there: straight from one edge of the box to
          // another cuts the corner, on the sheet (Sandiacre's 222)
          for (const ll of [...out.map(a => atco2ll[a]), nodeLL.get(back[back.length - 1])]) {
            const n = push(ll);
            if (n >= 2 && edges[n - 2] === undefined) edges[n - 2] = null;
          }
          follow(back.reverse());
          gaps.push({ from: A.a, to: B.a, stops: out.length });
          continue;
        }
      }
    }
    if (path && path.length >= 2) {
      let plen = 0; for (let j = 0; j < path.length - 1; j++) plen += kmLL(nodeLL.get(path[j]), nodeLL.get(path[j + 1]));
      if (plen > Math.max(2.5 * crow, crow + 0.6)) { fallbacks.push({ from: A.a, to: B.a, why: 'ratio ' + (plen / (crow || 0.001)).toFixed(2) }); path = null; }
    } else if (A.n == null || B.n == null) { fallbacks.push({ from: A.a, to: B.a, why: 'unsnapped' }); path = null; }
    else if (!path) { fallbacks.push({ from: A.a, to: B.a, why: 'no path' }); }
    if (path && path.length >= 2) {
      follow(path);
    } else {                                            // chord fallback
      const n = push(B.n != null ? nodeLL.get(B.n) : atco2ll[B.a]);
      if (n >= 2) edges[n - 2] = null;
    }
  }
  // REACH TOWARD, opt-in with match_cfg.json "reachToward" (buses-data OA-451 item 5):
  // carry a non-stop continuation along the road graph toward its next stop, bounded
  // in km, so the frame cut — not the last stop — decides where its arrow sits.
  // reach_toward.js says why. Added after the legs and before the ticks are projected,
  // so no stop moves; the ink past the last stop is what the frame then trims.
  const RT = (MCFG.reachToward || {})[r];
  if (RT && !closedLoop && VC !== 'intown') {
    // the chain the vias came from, before the box cut it: the same drops and prefixes
    let chainF = can.stops.filter(a => atco2ll[a]);
    const rtDrop = jwDrop(r, can.name); if (rtDrop.size) chainF = chainF.filter(a => !rtDrop.has(a));
    if (vp) chainF = chainF.filter(a => vp.some(p => a.startsWith(p)));
    if (vx) chainF = chainF.filter(a => !vx.includes(a));
    const aims = aimsFor(RT, chainF, atco2ll, inBbox);
    const reach = (side, aim) => {
      const endNode = side === 'start' ? snapped[0].n : snapped[snapped.length - 1].n;
      if (aim == null || endNode == null) return;
      const tgt = nearestNode(aim);
      const path = tgt == null ? null : (side === 'start' ? dijkstra(tgt, endNode) : dijkstra(endNode, tgt));
      const crow = kmLL(nodeLL.get(endNode), aim);
      let plen = 0; if (path) for (let j = 0; j < path.length - 1; j++) plen += kmLL(nodeLL.get(path[j]), nodeLL.get(path[j + 1]));
      if (!path || path.length < 2 || plen > Math.max(2.5 * crow, crow + 0.6)) {
        reachLog.push(r + ' ' + side + ': no road toward the next stop within bounds, line unchanged'); return;
      }
      const lls = path.map(n => nodeLL.get(n));
      const toks = []; for (let j = 1; j < path.length; j++) { toks.push(path[j - 1] + '>' + path[j]); const ck = ekey(path[j - 1], path[j]); OUT.edgeWay[ck] = edgeWay[ck]; }
      if (side === 'start') { pts.unshift(...lls.slice(0, -1)); edges.unshift(...toks); }
      else { pts.push(...lls.slice(1)); edges.push(...toks); }
      reachLog.push(r + ' ' + side + ': +' + (path.length - 1) + ' road segment(s), ' + plen.toFixed(2) + ' km toward the next stop');
    };
    if (vias[0] !== can.stops[0]) reach('start', aims.start);
    if (vias[vias.length - 1] !== can.stops[can.stops.length - 1]) reach('end', aims.end);
  }
  // project every DISPLAYED stop onto the polyline (ticks sit on the line)
  const stopT = {};
  for (const a of it) {
    const ll = atco2ll[a]; if (!ll) continue;
    let best = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][1] * k0, ay = pts[i][0], bx = pts[i + 1][1] * k0, by = pts[i + 1][0];
      const px = ll[1] * k0, py = ll[0];
      const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
      const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L2)) : 0;
      const qx = ax + vx * t, qy = ay + vy * t;
      const d = Math.hypot(px - qx, py - qy) * 111.32;     // km
      if (!best || d < best.dk) best = { i, t: +t.toFixed(4), dk: d };
    }
    if (best) stopT[a] = { i: best.i, t: best.t, d: +(best.dk * 1000).toFixed(1) };
  }
  // does the full chain continue beyond the matched portion at either end?
  // (gen_internal draws an off-map continuation arrow at such ends even when
  // the path finishes inside the frame, e.g. a neighbouring village)
  // 'Is this end of the drawn line also an end of the ROUTE?' The canonical answer
  // compares against the one direction the line was built from, which is right when
  // that direction IS the route. Under viaChain 'intown' it is not: the drawn line
  // is a loop assembled from both directions, so its two ends are the two ends of the
  // DISPLAYED chain, and the question becomes whether either of them is a terminus of
  // any direction the route runs. Ramsey's X31 arrives at Marriotts Drove and leaves
  // at Daintree Road, neither of which is a terminus of anything — both continue to
  // Peterborough, by different roads, which is what a one-way loop means and what the
  // sheet has to draw two arrows to say.
  const termini2 = new Set();
  for (const d of (full.directions || [])) if (d.stops.length) { termini2.add(d.stops[0]); termini2.add(d.stops[d.stops.length - 1]); }
  const contStart = !closedLoop && (VC === 'intown' ? !termini2.has(vias[0]) : vias[0] !== can.stops[0]);
  const contEnd = !closedLoop && (VC === 'intown' ? !termini2.has(vias[vias.length - 1]) : vias[vias.length - 1] !== can.stops[can.stops.length - 1]);
  OUT.routes[r] = { pts: pts.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]), edges, stopT, fallbacks, contStart, contEnd };
  const km = pts.reduce((s, p, i) => i ? s + kmLL(pts[i - 1], p) : 0, 0);
  // The worst projection is recorded on every route, not only the ones that warn, so
  // a later gate can read the number instead of recomputing it from the geometry.
  const far = Object.entries(stopT).map(([a, v]) => ({ a, d: v.d }))
    .sort((x, y) => y.d - x.d);
  OUT.routes[r].projMaxM = far.length ? far[0].d : 0;
  if (gaps.length) { OUT.routes[r].gaps = gaps; console.log(r + ': leaves the box and comes back ' + gaps.length + ' time(s) — ' + gaps.map(g => g.from + ' to ' + g.to + ' past ' + g.stops + ' stop(s)').join('; ')); }
  console.log(r + ': vias ' + vias.length + ', pts ' + pts.length + ', ' + km.toFixed(2) + ' km, fallbacks ' + fallbacks.length + (fallbacks.length ? ' [' + fallbacks.map(f => f.why).join('; ') + ']' : '') + ', worst tick ' + Math.round(OUT.routes[r].projMaxM) + ' m off the line');
  const over = far.filter(x => x.d > PROJ_WARN_M);
  if (over.length) {
    farReport.push({ r, over });
    console.error('match_routes: ' + r + ' — ' + over.length + ' of ' + far.length
      + ' stop tick(s) sit more than ' + PROJ_WARN_M + ' m from the line they are drawn on, worst '
      + Math.round(over[0].d) + ' m (' + (NAME[over[0].a] || over[0].a) + ').');
    console.error('  The line is built from ONE direction and the ticks come from BOTH, so this is'
      + ' what a one-way loop through different streets looks like: the drawn route does not go'
      + ' where those stops are, and the sheet will show no service along that leg.');
  }
}
if (farReport.length) {
  console.error('match_routes: ' + farReport.length + ' route(s) draw a tick more than ' + PROJ_WARN_M
    + ' m from their own line — ' + farReport.map(f => f.r).join(', ') + '. Look at the sheet before shipping it.');
}
if (EDGE_SNAP) OUT.edgeSnaps = edgeSnaps;       // absent unless opted in, so no committed file moves
if (reachLog.length) console.log('reachToward: ' + reachLog.join('; '));
fs.writeFileSync(DIR + '/routes_paths.json', JSON.stringify(OUT));
console.log('routes_paths.json written: ' + Object.keys(OUT.routes).length + ' routes, ' + Object.keys(OUT.edgeWay).length + ' road edges used');
}

if (require.main === module) main();
module.exports = { main };
