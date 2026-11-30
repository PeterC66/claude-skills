/*
 * pull_roads.js --print-query / --from-json (buses-data plan T3a, 30 Nov 2026).
 *
 * An offline build asks the local OSM index (osm_local.py) the road-graph question
 * pull_roads.js would have sent to Overpass, and hands the answer back with
 * --from-json. Two things must hold for that to be the same build as an Overpass one:
 * the question printed is the question fetched, and an answer to a DIFFERENT
 * question -- another box, a stale file, a saved Overpass reply with no `query` --
 * is refused rather than drawn. Nothing here reaches the network: --print-query and
 * --from-json both return before the fetch.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ENGINE_DIR } = require('./_engine');

const SCRIPT = path.join(ENGINE_DIR, 'pull_roads.js');

function s2() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-roads-'));
  fs.writeFileSync(path.join(dir, 'atco2ll.json'), JSON.stringify({ A: [52.05, 0.05], B: [52.06, 0.07] }));
  fs.writeFileSync(path.join(dir, 'routes_atco.json'), JSON.stringify({ 1: ['A', 'B'] }));
  return dir;
}

function run(dir, ...args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8' });
}

function answer(query) {
  return {
    version: 0.6, osm3s: { timestamp_osm_base: '2026-11-28T21:20:38Z' }, query,
    elements: [{ type: 'way', id: 7, nodes: [1, 2], tags: { highway: 'primary', name: 'High St', ref: 'A1' },
                 geometry: [{ lat: 52.05, lon: 0.05 }, { lat: 52.06, lon: 0.07 }] }],
  };
}

test('--print-query prints the one Overpass query and fetches nothing', () => {
  const dir = s2();
  const r = run(dir, '--print-query');
  assert.strictEqual(r.status, 0, r.stderr);
  const q = r.stdout.trim().split('\n').filter(l => l.startsWith('[out:json]'));
  assert.strictEqual(q.length, 1);
  assert.match(q[0], /^\[out:json\]\[timeout:90\];way\["highway"~".*"\]\([-\d.,]+\);out geom;$/);
  assert.ok(!fs.existsSync(path.join(dir, 'roads_geo.json')));
});

test('--from-json draws the answer to its own question', () => {
  const dir = s2();
  const q = run(dir, '--print-query').stdout.trim().split('\n').pop();
  fs.writeFileSync(path.join(dir, 'ans.json'), JSON.stringify(answer(q)));
  const r = run(dir, '--from-json', 'ans.json');
  assert.strictEqual(r.status, 0, r.stderr);
  const roads = JSON.parse(fs.readFileSync(path.join(dir, 'roads_geo.json'), 'utf8'));
  assert.deepStrictEqual(roads.ways.map(w => w.id), [7]);
  assert.deepStrictEqual(roads.ways[0].geometry, [[52.05, 0.05], [52.06, 0.07]]);
  assert.deepStrictEqual(roads.ways[0].tags, { name: 'High St', highway: 'primary', ref: 'A1' });
});

test('the file name after --from-json is not read as the margin', () => {
  // marginKm is the first bare argument; a file named "2.5" would otherwise widen the box.
  const dir = s2();
  const q = run(dir, '--print-query').stdout.trim().split('\n').pop();
  fs.writeFileSync(path.join(dir, '2.5'), JSON.stringify(answer(q)));
  const r = run(dir, '--from-json', '2.5');
  assert.strictEqual(r.status, 0, r.stderr);
});

test('an answer to another box is refused and nothing is written', () => {
  const dir = s2();
  const q = run(dir, '--print-query').stdout.trim().split('\n').pop();
  fs.writeFileSync(path.join(dir, 'ans.json'), JSON.stringify(answer(q.replace('(52.', '(51.'))));
  const r = run(dir, '--from-json', 'ans.json');
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /REFUSED/);
  assert.ok(!fs.existsSync(path.join(dir, 'roads_geo.json')));
});

test('an answer that does not say what it answers is refused', () => {
  const dir = s2();
  const a = answer('x'); delete a.query;
  fs.writeFileSync(path.join(dir, 'ans.json'), JSON.stringify(a));
  const r = run(dir, '--from-json', 'ans.json');
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /carries no `query`/);
});
