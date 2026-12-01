// pull_roads.js --from-json REFUSES a roads answer too big to read, with exit 3, rather
// than crashing in JSON.parse. Thetford's 721 MB answer (buses-data plan, the fourth
// sample, 30 November 2026) ended a 614 s build in ERR_STRING_TOO_LONG. The limit is
// 400 MB; PULL_ROADS_MAX_BYTES lowers it so this test needs no 400 MB file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { scratchDir } = require('../assets/scratch');

const PULL = path.join(__dirname, '..', 'assets', 'pull_roads.js');

function folder() {
  const d = scratchDir('roads-too-big-');
  fs.writeFileSync(path.join(d, 'atco2ll.json'), JSON.stringify({ A1: [52, 0], A2: [52.01, 0.01] }));
  fs.writeFileSync(path.join(d, 'routes_intown_atco.json'), JSON.stringify({ R1: ['A1', 'A2'] }));
  fs.writeFileSync(path.join(d, '_roads_osm.json'), JSON.stringify({ query: 'not this box', elements: [] }) + ' '.repeat(5000));
  return d;
}
const run = (d, env) => spawnSync(process.execPath, [PULL, '--from-json', '_roads_osm.json'],
  { cwd: d, env: { ...process.env, LEAFLET_DIR: d, ...env }, encoding: 'utf8' });

test('an answer over the limit is refused with exit 3 and writes no roads_geo.json', () => {
  const d = folder();
  const r = run(d, { PULL_ROADS_MAX_BYTES: '1000' });
  assert.strictEqual(r.status, 3, r.stderr);
  assert.match(r.stderr, /REFUSED .* MB, more than the .* MB a build can read/);
  assert.ok(!fs.existsSync(path.join(d, 'roads_geo.json')));
});

test('CONTROL: under the limit the same file is read, and refused only for answering another box', () => {
  const d = folder();
  const r = run(d, {});
  assert.notStrictEqual(r.status, 3);
  assert.match(r.stderr, /answers a different query/);
});
