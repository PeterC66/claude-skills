// match_routes.js builds a route's line from its FIRST canonical direction. Washford's
// 28 (buses-data plan, the fifth sample, 1 December 2026) lists a Taunton to Bishops
// Lydeard short working first, which never comes within 17 km of Washford, so the route
// was "<2 in-bbox stops, skipped" and a bus calling 90 m from the centre was "not shown
// on this map". Where the first direction would draw nothing, the direction with most
// stops in the box is drawn instead; a route whose first direction is in the box keeps
// exactly the line it had.
//
// The fixture is prove-red-via-chain.js's square: four streets round a 1.1 km block.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { scratchDir } = require('../assets/scratch');

const MATCH = path.join(__dirname, '..', 'assets', 'match_routes.js');
const LAT0 = 52.0, LON0 = 0.0, DLAT = 0.010, DLON = 0.0162;
const NW = [LAT0 + DLAT, LON0], NE = [LAT0 + DLAT, LON0 + DLON], SE = [LAT0, LON0 + DLON], SW = [LAT0, LON0];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const dense = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));
const way = (id, name, from, to) => {
  const geometry = dense(from, to, 10);
  return { id, tags: { name, highway: 'unclassified', oneway: 'no' }, nodes: geometry.map((_, i) => id * 100 + i), geometry };
};
const roads_geo = {
  bbox: [LAT0 - 0.002, LON0 - 0.003, LAT0 + DLAT + 0.002, LON0 + DLON + 0.003],
  ways: [way(1, 'North Street', NW, NE), way(2, 'East Street', NE, SE), way(3, 'South Street', SE, SW), way(4, 'West Street', SW, NW)],
};
const S = {
  FIXT001: lerp(NW, NE, 0.33), FIXT002: lerp(NW, NE, 0.66), FIXT003: lerp(NE, SE, 0.33), FIXT004: lerp(NE, SE, 0.66),
  FARA001: [LAT0 + 0.20, LON0 + 0.20], FARA002: [LAT0 + 0.25, LON0 + 0.25],   // a short working 25 km off
  FARB001: [LAT0 - 0.20, LON0 + DLON],
};
const THROUGH = { name: 'Through', stops: ['FIXT001', 'FIXT002', 'FIXT003', 'FIXT004', 'FARB001'] };
const SHORT = { name: 'Short working', stops: ['FARA001', 'FARA002'] };

function run(routes_full) {
  const d = scratchDir('firstdir-');
  const w = (f, v) => fs.writeFileSync(path.join(d, f), JSON.stringify(v));
  w('roads_geo.json', roads_geo);
  w('atco2ll.json', S);
  w('atco2name.json', Object.fromEntries(Object.keys(S).map(k => [k, k])));
  w('routes_full_atco.json', routes_full);
  w('routes_intown_atco.json', Object.fromEntries(Object.keys(routes_full).map(r => [r, ['FIXT001', 'FIXT002', 'FIXT003', 'FIXT004']])));
  const log = execFileSync(process.execPath, [MATCH], { cwd: d, env: { ...process.env, LEAFLET_DIR: d }, stdio: 'pipe' }).toString();
  return { paths: JSON.parse(fs.readFileSync(path.join(d, 'routes_paths.json'), 'utf8')).routes, log };
}

test('a first direction that never reaches town is passed over for one that does (Washford 28)', () => {
  const { paths, log } = run({ R28: { directions: [SHORT, THROUGH], canonical: [SHORT, THROUGH] } });
  assert.ok(paths.R28, 'the route has a line');
  assert.ok(paths.R28.pts.length > 2);
  assert.match(log, /first direction \(to Short working\) has 0 stop\(s\) in the box; drawn from direction 2/);
});

test('a first direction already in town keeps exactly the line it had', () => {
  const alone = run({ R1: { directions: [THROUGH], canonical: [THROUGH] } }).paths.R1;
  const withShort = run({ R1: { directions: [THROUGH, SHORT], canonical: [THROUGH, SHORT] } }).paths.R1;
  assert.deepStrictEqual(withShort, alone);
});

test('a route with no direction in town is still skipped', () => {
  const { paths, log } = run({ R9: { directions: [SHORT], canonical: [SHORT] } });
  assert.strictEqual(paths.R9, undefined);
  assert.match(log, /R9: <2 in-bbox stops, skipped/);
});
