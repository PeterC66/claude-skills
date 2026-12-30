// Three streets a bus never takes, all found on St Ives' 9 (engine 1.2.20, 30 December 2026).
// A road OpenStreetMap closes to buses was drawn because pull_roads.js dropped the tag; and a
// route that leaves the road box and comes back was joined by the shortest road between the
// two stops either side, a hop no bus makes. Each case is a small graph of its own.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ENGINE_DIR: A, load } = require('./_engine');
const { scratchDir } = load('scratch.js');

const KX = 111.32 * Math.cos(52 * Math.PI / 180);
const at = (x, y) => [52 + y / 111.32, x / KX];                       // km east, km north
let nid = 1;
const node = new Map();
const idOf = p => { const k = p.join(); if (!node.has(k)) node.set(k, nid++); return node.get(k); };
const way = (id, name, tags, ...xy) => {
  const pts = [];
  for (let i = 0; i < xy.length - 1; i++) for (let k = 0; k <= 10; k++) pts.push([+(xy[i][0] + (xy[i + 1][0] - xy[i][0]) * k / 10).toFixed(4), +(xy[i][1] + (xy[i + 1][1] - xy[i][1]) * k / 10).toFixed(4)]);
  const u = pts.filter((p, i) => !i || p.join() !== pts[i - 1].join());
  return { type: 'way', id, tags: { name, highway: 'unclassified', ...tags }, nodes: u.map(idOf), geometry: u.map(p => { const [lat, lon] = at(...p); return { lat, lon }; }) };
};
function match(ways, box, stops, chain, cfg) {
  const d = scratchDir('closed-'), w = (f, v) => fs.writeFileSync(path.join(d, f), JSON.stringify(v));
  const run = (f, ...a) => execFileSync(process.execPath, [path.join(A, f), ...a], { cwd: d, env: { ...process.env, LEAFLET_DIR: d }, stdio: 'pipe' }).toString();
  const ll = Object.fromEntries(Object.entries(stops).map(([k, p]) => [k, at(...p)]));
  const inB = p => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];
  w('atco2ll.json', ll);
  w('routes_full_atco.json', { 9: { directions: [{ name: 'x', stops: chain }], canonical: [{ name: 'x', stops: chain }] } });
  w('routes_intown_atco.json', { 9: chain.filter((a, i) => inB(stops[a]) && chain.indexOf(a) === i) });
  if (cfg) w('match_cfg.json', cfg);
  w('_roads.json', { query: run('pull_roads.js', '--print-query').trim(), elements: ways });
  run('pull_roads.js', '--from-json', '_roads.json');
  const geo = JSON.parse(fs.readFileSync(path.join(d, 'roads_geo.json')));
  const [s, west] = at(box[0], box[1]), [n, e] = at(box[2], box[3]);
  w('roads_geo.json', { ...geo, bbox: [s, west, n, e] });
  run('match_routes.js');
  const out = JSON.parse(fs.readFileSync(path.join(d, 'routes_paths.json'))), r = out.routes['9'];
  const canon = t => t.split('>').sort((a, b) => (+a < +b ? -1 : 1)).join('|');
  return { geo, r, roads: new Set(r.edges.filter(Boolean).map(t => out.edgeWay[canon(t)].name)) };
}

// Two banks: the short way over is Old Bridge, the long one the Bypass (1.6 km against 1.0).
const BOX = [-1, -1, 3, 2];
const river = (tags, extra = []) => [way(1, 'Old Bridge', tags, [0, 0], [1, 0]), way(2, 'Bypass', {}, [0, 0], [0, 0.3], [1, 0.3], [1, 0]),
  way(3, 'West Road', {}, [-0.5, 0], [0, 0]), way(4, 'East Road', {}, [1, 0], [1.5, 0]), ...extra];
const BANKS = { P: [-0.5, 0], Q: [1.5, 0] };

test('a road closed to motor vehicles is not driven over', () => {
  assert.deepStrictEqual(match(river({ motor_vehicle: 'no' }), BOX, BANKS, ['P', 'Q']).roads, new Set(['West Road', 'Bypass', 'East Road']));
});
test('an open road is still the short way, and is written as it always was', () => {
  const { roads, geo } = match(river({}), BOX, BANKS, ['P', 'Q']);
  assert.ok(roads.has('Old Bridge'));
  assert.ok(!JSON.stringify(geo).includes('noBus'));
});
test('a bus gate is open to buses, and "private" or "destination" closes nothing', () => {
  for (const t of [{ motor_vehicle: 'no', bus: 'yes' }, { access: 'no', psv: 'yes' }, { access: 'private' }, { motor_vehicle: 'destination' }])
    assert.ok(match(river(t), BOX, BANKS, ['P', 'Q']).roads.has('Old Bridge'), JSON.stringify(t));
});
test('a closed road with a stop on it is open: the timetable says so', () => {
  assert.ok(match(river({ vehicle: 'no' }), BOX, { ...BANKS, M: [0.5, 0] }, ['P', 'M', 'Q']).roads.has('Old Bridge'));
});
test('a closed road with no way round is driven, never replaced by a straight chord', () => {
  const only = river({ motor_vehicle: 'no' }).filter(w => w.id !== 2);
  const { roads, r } = match(only, BOX, BANKS, ['P', 'Q']);
  assert.ok(roads.has('Old Bridge'));
  assert.ok(!r.edges.includes(null));
});
test('nor is it avoided by an absurd detour', () => {
  const far = [...river({ motor_vehicle: 'no' }).filter(w => w.id !== 2), way(5, 'Miles Round', {}, [0, 0], [0, 6], [1, 6], [1, 0])];
  assert.ok(match(far, BOX, BANKS, ['P', 'Q']).roads.has('Old Bridge'));
});

// Kilometres of roadless join that lie inside the box, where the sheet could show them.
const joinsInside = (r, box) => r.edges.reduce((km, e, i) => {
  if (e !== null) return km;
  const [a, b] = [r.pts[i], r.pts[i + 1]].map(p => [p[1] * KX, (p[0] - 52) * 111.32]), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let inside = 0;
  for (let k = 0; k < 200; k++) { const x = a[0] + (b[0] - a[0]) * (k + 0.5) / 200, y = a[1] + (b[1] - a[1]) * (k + 0.5) / 200; if (x > box[0] && x < box[2] && y > box[1] && y < box[3]) inside++; }
  return km + len * inside / 200;
}, 0);

// The loop: out of the box by South Road, six villages, and back in by Fen Road. Low Road
// joins the two ends inside the box, and no bus uses it.
const LOOP = [way(1, 'High Street', {}, [0, 1], [0, 0]), way(2, 'South Road', {}, [0, 0], [0, -1.5]), way(3, 'Low Road', {}, [0, 0], [2, 0]), way(4, 'Fen Road', {}, [2, 0], [2, -1.5]), way(5, 'East Street', {}, [2, 0], [2, 1])];
const VILLAGES = { T: [0, 1], G: [0, -0.2], V1: [0, -4], V2: [1, -6], V3: [2, -4], F: [2, -0.2], E: [2, 1] };
test('a loop out of the box and back is drawn by its own roads, not joined across', () => {
  const { roads, r } = match(LOOP, [-1, -1, 3, 2], VILLAGES, ['T', 'G', 'V1', 'V2', 'V3', 'F', 'E']);
  assert.deepStrictEqual(roads, new Set(['High Street', 'South Road', 'Fen Road', 'East Street']));
  assert.deepStrictEqual(r.gaps, [{ from: 'G', to: 'F', stops: 3 }]);
  assert.ok(joinsInside(r, [-1, -1, 3, 2]) < 0.1);
  assert.strictEqual(r.edges.length, r.pts.length - 1);
});
test('out by one side and back by another, the join does not cut the corner (Sandiacre 222)', () => {
  const corner = [way(1, 'High Street', {}, [0, 1], [0, 0]), way(2, 'South Road', {}, [0, 0], [0, -1.5]), way(3, 'Low Road', {}, [0, 0], [2, 0]), way(4, 'East Road', {}, [2, 0], [3.5, 0]), way(5, 'North Street', {}, [2, 0], [2, 1])];
  const { roads, r } = match(corner, [-1, -1, 3, 2], { T: [0, 1], G: [0, -0.2], V1: [0, -4], V2: [6, -4], V3: [6, 0], F: [2.2, 0], E: [2, 1] }, ['T', 'G', 'V1', 'V2', 'V3', 'F', 'E']);
  assert.ok(roads.has('East Road') && !roads.has('Low Road'));
  assert.ok(joinsInside(r, [-1, -1, 3, 2]) < 0.1, 'a straight join is drawn inside the box');
});
test('one stop just outside the box is no loop, and the line stays as it was', () => {
  const near = { T: [0, 1], G: [0, -0.2], V1: [0, -1.1], F: [2, -0.2] };
  const { roads, r } = match(LOOP, [-1, -1, 3, 2], near, ['T', 'G', 'V1', 'F']);
  assert.ok(roads.has('Low Road'));
  assert.strictEqual(r.gaps, undefined);
});
test('a loop the config leaves out is no gap', () => {
  const { roads, r } = match(LOOP, [-1, -1, 3, 2], VILLAGES, ['T', 'G', 'V1', 'V2', 'V3', 'F', 'E'], { viaExclude: { 9: ['V1', 'V2', 'V3'] } });
  assert.ok(roads.has('Low Road'));
  assert.strictEqual(r.gaps, undefined);
});
