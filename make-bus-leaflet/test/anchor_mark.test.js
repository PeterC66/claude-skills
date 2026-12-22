'use strict';
/*
 * anchor_mark — design.anchorMark "explained": the black square only where the Key
 * explains it (engine 1.2.18). On the 1.2.17 contact sheets 27 of 33 towns had a square
 * nothing explained. Drawn on two real fixtures: at Beaconsfield no route ends at the
 * anchor, at March the 32, 302 and ZIP2 do.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR, load } = require('./_engine');
const { stationWords, onLine } = load('anchor_mark.js');
const { anchorOf } = load('silent_faults.js');
const { parseSvg } = load('quality_metrics.js');

const AREAS = path.join(__dirname, 'fixtures', 'estate', 'Areas');

function draw(t, town, fn) {
  const from = path.join(AREAS, town, 'ci-reference');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchor-mark-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of fs.readdirSync(from)) if (fs.statSync(path.join(from, f)).isFile() && !f.endsWith('.svg')) fs.copyFileSync(path.join(from, f), path.join(dir, f));
  const file = path.join(dir, 'routes.json'), rj = JSON.parse(fs.readFileSync(file, 'utf8'));
  rj.design = { ...rj.design, anchorEndsKey: true };
  fn(rj);
  fs.writeFileSync(file, JSON.stringify(rj));
  const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_internal.js')], { cwd: dir, encoding: 'utf8', env: { ...process.env, SKILL_ASSETS: ENGINE_DIR } });
  assert.strictEqual(r.status, 0, (r.stderr || '').slice(-600));
  const svg = fs.readFileSync(path.join(dir, 'internal.svg'), 'utf8');
  return { svg, rj, P: parseSvg(svg) };
}
const mapSquare = svg => /width="3\.4" height="3\.4" rx="0\.5" fill="#111"/.test(svg);
const keySquare = svg => /width="3\.2" height="3\.2" rx="0\.5" fill="#111"/.test(svg);
const explained = rj => { rj.design.anchorMark = 'explained'; };

test('no route ends at the anchor: a dot on the line, the name kept, no Key row, and the checks still find it', (t) => {
  const was = draw(t, 'Beaconsfield', () => {}), now = draw(t, 'Beaconsfield', explained);
  assert.ok(mapSquare(was.svg) && !keySquare(was.svg), 'premise: a square, and nothing in the Key');
  assert.ok(!mapSquare(now.svg), 'the square is still drawn');
  assert.ok(!keySquare(now.svg));
  const name = P => P.texts.find(x => x.bold && x.halo && x.text === now.rj.anchorLabel);
  assert.deepStrictEqual([name(now.P).x, name(now.P).y], [name(was.P).x, name(was.P).y]);
  const [at] = anchorOf(was.P, was.rj), dots = anchorOf(now.P, now.rj);
  assert.strictEqual(dots.length, 1);
  // the stop's own tick is 5.26 mm away here, on another lane; 72 mm away at Little Melton
  assert.ok(Math.hypot(dots[0][0] - at[0], dots[0][1] - at[1]) <= 2, 'the dot is not at the stop its name is beside');
  const ticks = P => P.circles.filter(c => Math.abs(c.r - 0.8) < 0.02).length;
  assert.strictEqual(ticks(now.P), ticks(was.P), 'one stop, one dot: the stop\'s own tick should have gone');
});

test('a route ends at the anchor: the square stays, and the Key says which', (t) => {
  const { svg, P, rj } = draw(t, 'March', explained);
  assert.ok(mapSquare(svg) && keySquare(svg));
  assert.match(svg, />32, 302 and ZIP2 start and finish here</);
  assert.strictEqual(anchorOf(P, rj).length, 1);
});

test('a bus station nothing ends at keeps its square, named in the Key', (t) => {
  const { svg } = draw(t, 'Beaconsfield', rj => { explained(rj); rj.anchorLabel = 'Beaconsfield Bus Station'; });
  assert.ok(mapSquare(svg) && keySquare(svg));
  assert.match(svg, />Bus station</);
});

test('the dot is on the nearest line, or at the stop when no line is near', () => {
  assert.deepStrictEqual(onLine([10, 10], [[[0, 8], [20, 8]], [[0, 11], [20, 11]]]), [10, 11]);
  assert.deepStrictEqual(onLine([10, 10], [[[0, 15], [20, 15]]]), [10, 10]);
});

test('what counts as a bus station by name', () => {
  for (const s of ['Sutton Bus Station', 'Town Bus Stn', 'bus station (stand A)']) assert.strictEqual(stationWords(s), 'Bus station', s);
  assert.strictEqual(stationWords('Hatfield Interchange'), 'Bus interchange');
  for (const s of ['Rail Freight Interchange', 'Bus Station Road', 'Interchange Way', 'Fair View', '', undefined]) assert.strictEqual(stationWords(s), null, String(s));
});
