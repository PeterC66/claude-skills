// S2 asset: pull the OSM ROAD GRAPH for a town -> roads_geo.json
// Used by the internalRoads drawing model (road-skeleton internal map):
// match_routes.js routes each bus line along these ways, and gen_internal.js
// draws/labels the used roads. Generic for any town.
//
// Run from inside the town's S2 working dir (needs atco2ll.json + a routes
// stop-list file). Usage:  node pull_roads.js [marginKm]
//   bbox = extent of the DRAWN stops (routes_intown_atco.json, falling back to
//   routes_atco.json) + marginKm (default 0.6).
// Output: roads_geo.json  { bbox:[s,w,n,e], ways:[{id,nodes,geometry,tags}] }
//   tags kept: name, highway, oneway, ref; and noBus: true on a way closed to buses.
//
// Overpass etiquette: GET with an explicit User-Agent (Node fetch sends none
// and gets 406 — see gotchas), retry across mirrors.
//
// OFFLINE (buses-data plan T3a, 30 Nov 2026): two flags let a build answer the
// question from the local OSM index (osm_local.py) instead of Overpass, in the
// SAME Overpass QL, so the two ways of answering can differ only in the data.
//   --print-query       print the exact query this run would send, and stop
//   --from-json <file>  read the answer from <file> instead of fetching it; the
//                       file must carry the `query` it answers (osm_local.py
//                       writes it) and that query must be this run's, or the
//                       answer is refused -- an answer to another box is not
//                       an answer to this one.
// Neither touches the network. Run from the town's S2 folder, as above.
const fs = require('fs');
const { loadJourneyDrops } = require('./journey_drop');
function main() {   // OA-344: the body is guarded, not re-indented — see test/asset_load.test.js
const DIR = process.env.LEAFLET_DIR || process.cwd();
const ARGV = process.argv.slice(2);
// --reuse: do not fetch if a roads_geo.json is already here whose stored bbox
// CONTAINS the box this run needs. See the REUSE block below for why (OA-159).
const REUSE = ARGV.includes('--reuse');
const PRINT_QUERY = ARGV.includes('--print-query');
const fromAt = ARGV.indexOf('--from-json');
const FROM_JSON = fromAt >= 0 ? ARGV[fromAt + 1] : null;
if (fromAt >= 0 && !FROM_JSON) throw new Error('--from-json needs a file');
const marginKm = parseFloat(ARGV.filter((a, i) => !a.startsWith('--') && i !== fromAt + 1)[0] || '0.6');

const atco2ll = JSON.parse(fs.readFileSync(DIR + '/atco2ll.json', 'utf8'));
const routes = (function () {
  for (const f of ['routes_intown_atco.json', 'routes_atco.json']) {
    try { return JSON.parse(fs.readFileSync(DIR + '/' + f, 'utf8')); } catch (e) { }
  }
  throw new Error('no routes_intown_atco.json or routes_atco.json in ' + DIR);
})();

let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180, n = 0;
for (const r in routes) for (const a of routes[r]) {
  const ll = atco2ll[a]; if (!ll) continue; n++;
  if (ll[0] < minLat) minLat = ll[0]; if (ll[0] > maxLat) maxLat = ll[0];
  if (ll[1] < minLon) minLon = ll[1]; if (ll[1] > maxLon) maxLon = ll[1];
}
if (!n) throw new Error('no stop coords found');

// --- reach extension (item-3 truncated-tails fix) --------------------------
// The display bbox above is sized from the DRAWN stops, so a route whose next
// real stop sits just outside town has no road geometry past its last in-box
// stop — match_routes then stops there and gen_internal draws the "to X"
// continuation arrow at an interior junction instead of the frame edge.
// For each route listed in match_cfg.json's reachExtend, union a few more of
// its real full-chain stops into the bbox so the pull (and match_routes) reach
// out past where the fisheye + frame actually cut the tail. This feeds EXTRA
// geometry only; routes_intown_atco.json (which stops get ticks/badges) is
// untouched. Candidate stops are filtered through the SAME viaPrefixes/
// viaExclude rules and journey_weights.json minority drops match_routes applies, so an excluded variant-loop (e.g. St
// Ives 9's Hilton/Elsworth village detour) is never silently reintroduced.
// Config: match_cfg.json "reachExtend":{ "<route>":{ "start":N, "end":N } }
//   start/end = how many extra filtered-chain stops to add beyond the current
//   in-bbox portion at the chain's start / end (matching contStart / contEnd).
const dispBox = [minLat, minLon, maxLat, maxLon];  // pre-extension display extent
try {
  const MCFG = JSON.parse(fs.readFileSync(DIR + '/match_cfg.json', 'utf8'));
  const RE = MCFG.reachExtend;
  if (RE) {
    const FULL = JSON.parse(fs.readFileSync(DIR + '/routes_full_atco.json', 'utf8'));
    const inDisp = ll => ll[0] >= dispBox[0] && ll[0] <= dispBox[2] && ll[1] >= dispBox[1] && ll[1] <= dispBox[3];
    for (const r in RE) {
      const f = FULL[r]; if (!f) continue;
      const can = (f.canonical && f.canonical[0]) || (f.directions && f.directions[0]); if (!can) continue;
      let chain = can.stops.filter(a => atco2ll[a]);
      const jd = loadJourneyDrops(DIR)(r, can.name); if (jd.size) chain = chain.filter(a => !jd.has(a));   // OA-452, as match_routes
      const vp = (MCFG.viaPrefixes || {})[r]; if (vp) chain = chain.filter(a => vp.some(p => a.startsWith(p)));
      const vx = (MCFG.viaExclude || {})[r]; if (vx) chain = chain.filter(a => !vx.includes(a));
      const inIdx = []; chain.forEach((a, i) => { if (inDisp(atco2ll[a])) inIdx.push(i); });
      if (!inIdx.length) continue;
      const add = [], sN = RE[r].start | 0, eN = RE[r].end | 0;
      if (sN) { const f0 = inIdx[0]; for (let i = f0 - 1; i >= Math.max(0, f0 - sN); i--) add.push(chain[i]); }
      if (eN) { const l0 = inIdx[inIdx.length - 1]; for (let i = l0 + 1; i <= Math.min(chain.length - 1, l0 + eN); i++) add.push(chain[i]); }
      for (const a of add) {
        const ll = atco2ll[a]; if (!ll) continue;
        if (ll[0] < minLat) minLat = ll[0]; if (ll[0] > maxLat) maxLat = ll[0];
        if (ll[1] < minLon) minLon = ll[1]; if (ll[1] > maxLon) maxLon = ll[1];
      }
      if (add.length) console.log('reachExtend ' + r + ': +' + add.length + ' stops (' + add.join(',') + ')');
    }
  }
} catch (e) { /* no match_cfg / reachExtend -> unchanged behaviour */ }

// --- reach toward (buses-data OA-451 item 5) ---------------------------------
// The bounded alternative for a NON-STOP continuation, whose next real stop is too
// far away for reachExtend: union the point <km> toward that stop into the box, and
// match_routes.js carries the line along the roads to it. reach_toward.js says why.
// Config: match_cfg.json "reachToward":{ "<route>":{ "start":km, "end":km } }
try {
  const MCFG = JSON.parse(fs.readFileSync(DIR + '/match_cfg.json', 'utf8'));
  const RT = MCFG.reachToward;
  if (RT) {
    const { aimsFor } = require('./reach_toward');
    const FULL = JSON.parse(fs.readFileSync(DIR + '/routes_full_atco.json', 'utf8'));
    const inDisp = ll => ll[0] >= dispBox[0] && ll[0] <= dispBox[2] && ll[1] >= dispBox[1] && ll[1] <= dispBox[3];
    for (const r in RT) {
      const f = FULL[r]; if (!f) continue;
      const can = (f.canonical && f.canonical[0]) || (f.directions && f.directions[0]); if (!can) continue;
      let chain = can.stops.filter(a => atco2ll[a]);
      const jd = loadJourneyDrops(DIR)(r, can.name); if (jd.size) chain = chain.filter(a => !jd.has(a));
      const vp = (MCFG.viaPrefixes || {})[r]; if (vp) chain = chain.filter(a => vp.some(p => a.startsWith(p)));
      const vx = (MCFG.viaExclude || {})[r]; if (vx) chain = chain.filter(a => !vx.includes(a));
      const aims = aimsFor(RT[r], chain, atco2ll, inDisp);
      for (const side of ['start', 'end']) {
        const ll = aims[side]; if (!ll) continue;
        if (ll[0] < minLat) minLat = ll[0]; if (ll[0] > maxLat) maxLat = ll[0];
        if (ll[1] < minLon) minLon = ll[1]; if (ll[1] > maxLon) maxLon = ll[1];
        console.log('reachToward ' + r + ' ' + side + ': box takes in ' + ll.map(v => v.toFixed(5)).join(','));
      }
    }
  }
} catch (e) { /* no match_cfg / reachToward -> unchanged behaviour */ }

const latM = marginKm / 111.32, lonM = marginKm / (111.32 * Math.cos(((minLat + maxLat) / 2) * Math.PI / 180));
const bbox = [minLat - latM, minLon - lonM, maxLat + latM, maxLon + lonM];

// --- REUSE (OA-159) --------------------------------------------------------
// A road graph is an INPUT, and re-fetching an input is a decision rather than
// housekeeping. Until 2026-08-29 this script had no cache, no skip and no
// offline mode: it queried Overpass every time it was called, which meant every
// CONFIG-only place rebuild silently took whatever OSM had changed since the
// last build, at the exact moment it was trying to attribute a config change.
// It fired on the first sheet it was looked for on -- St Neots Town Centre
// v2.13, a two-line label correction, came back with one OSM way split in two
// at a shared vertex: identical coordinates, identical ink, and nothing would
// have reported it.
//
// The check is CONTAINMENT, not existence. An existing graph is only reusable
// if its stored bbox covers the box this run needs -- a config change that adds
// a stop or widens the fit enlarges the box, and reusing a smaller graph would
// draw routes off the end of the road network. So the reuse is refused, loudly,
// and the pull happens. That is the difference between a cache and a shortcut.
if (REUSE) {
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(DIR + '/roads_geo.json', 'utf8')); } catch (e) { }
  const pb = prev && Array.isArray(prev.bbox) && prev.bbox.length === 4 ? prev.bbox : null;
  if (!pb) {
    console.log('pull_roads --reuse: no usable roads_geo.json here — pulling.');
  } else if (pb[0] <= bbox[0] && pb[1] <= bbox[1] && pb[2] >= bbox[2] && pb[3] >= bbox[3]) {
    console.log('pull_roads --reuse: kept the existing roads_geo.json (' +
      (prev.ways || []).length + ' ways); its bbox ' + pb.map(x => x.toFixed(4)).join(',') +
      ' contains the ' + bbox.map(x => x.toFixed(4)).join(',') + ' this run needs. No Overpass call.');
    return;
  } else {
    console.log('pull_roads --reuse: REFUSED — the existing bbox ' + pb.map(x => x.toFixed(4)).join(',') +
      ' does not contain the ' + bbox.map(x => x.toFixed(4)).join(',') + ' this run needs. Pulling.');
  }
}

// Highways a bus (or its road context) can plausibly use. service is included
// for bus-station / supermarket loops; match_routes.js penalises it so paths
// prefer real roads.
const HW = '^(motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|busway|bus_guideway|service)$';
const q = `[out:json][timeout:90];way["highway"~"${HW}"](${bbox.join(',')});out geom;`;
if (PRINT_QUERY) { process.stdout.write(q + '\n'); return; }

// Is this way closed to buses? OSM's access tags run from the general to the particular and
// the most particular one present decides, so a bus gate (motor_vehicle=no, bus=yes) is open.
// Only a plain `no` closes a road: `private` is what most bus stations and depots say, and
// `destination` still lets a bus call. St Ives Bridge (way 22974367, motor_vehicle=no) is the
// case: until engine 1.2.20 the tag was dropped here and the 9 was drawn over it.
const BUSWAY = new Set(['busway', 'bus_guideway']);
function closedToBuses(t) {
  if (BUSWAY.has(t.highway)) return false;
  const k = ['bus', 'psv', 'motor_vehicle', 'vehicle', 'access'].find(x => t[x] !== undefined);
  return !!k && t[k] === 'no';
}

function writeRoads(j) {
  const ways = [];
  for (const e of j.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
    const t = e.tags || {};
    ways.push({
      id: e.id,
      nodes: e.nodes,
      geometry: e.geometry.map(p => [p.lat, p.lon]),
      // noBus only where it is true: JSON drops undefined, so an open road reads as it always did
      tags: { name: t.name, highway: t.highway, oneway: t.oneway, ref: t.ref, noBus: closedToBuses(t) || undefined }
    });
  }
  const named = new Set(ways.filter(w => w.tags.name).map(w => w.tags.name));
  fs.writeFileSync(DIR + '/roads_geo.json', JSON.stringify({ bbox, ways }));
  console.log('roads_geo.json: ' + ways.length + ' ways, ' +
    ways.reduce((s, w) => s + w.geometry.length, 0) + ' points, ' +
    named.size + ' named roads; bbox ' + bbox.map(x => x.toFixed(4)).join(','));
}

// A roads answer too big to read is REFUSED, not crashed on. V8 cannot hold a string
// past about 512 MB, and Thetford's 721 MB answer (buses-data plan, the fourth sample,
// 30 November 2026) ended a 614 s build in ERR_STRING_TOO_LONG. Exit 3 names it.
const MAX_ROADS_BYTES = +process.env.PULL_ROADS_MAX_BYTES || 400e6;   // the env is for the test only
if (FROM_JSON && fs.existsSync(FROM_JSON) && fs.statSync(FROM_JSON).size > MAX_ROADS_BYTES) {
  console.error('pull_roads --from-json: REFUSED — ' + FROM_JSON + ' is ' + Math.round(fs.statSync(FROM_JSON).size / 1e6) +
    ' MB, more than the ' + MAX_ROADS_BYTES / 1e6 + ' MB a build can read. The road box is too big for this frame: ' + q);
  process.exit(3);
}
if (FROM_JSON) {
  const j = JSON.parse(fs.readFileSync(FROM_JSON, 'utf8'));
  if (j.query !== q) {
    throw new Error('pull_roads --from-json: REFUSED — ' + FROM_JSON + (typeof j.query === 'string'
      ? ' answers a different query from the one this run needs:\n  it answers: ' + j.query + '\n  this needs: ' + q
      : ' carries no `query`, so nothing says which box it answers'));
  }
  if (!Array.isArray(j.elements)) throw new Error('pull_roads --from-json: ' + FROM_JSON + ' has no elements list');
  const base = (j.osm3s || {}).timestamp_osm_base || 'no stated date';
  console.log('pull_roads --from-json: ' + j.elements.length + ' elements from ' + FROM_JSON + ' (data of ' + base + ')');
  writeRoads(j);
  return;
}

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
(async () => {
  let j = null, lastErr = null;
  for (const base of MIRRORS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(base + '?data=' + encodeURIComponent(q), {
          headers: { 'User-Agent': 'make-bus-leaflet/1.0', 'Accept': 'application/json' }
        });
        if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + base);
        j = await res.json(); break;
      } catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 3000)); }
    }
    if (j) break;
  }
  if (!j) throw lastErr || new Error('Overpass failed');
  writeRoads(j);
})();
}

if (require.main === module) main();
module.exports = { main };
