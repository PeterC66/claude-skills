/*
 * The complexity gate counts K5 and D5 over the internal sheet's frame (engine release 3,
 * buses-data plan item 19), and the frame is sheet_frame.js's internalFrame().
 *
 * Two properties, each proved on real fixtures:
 *
 * 1. THE GATE'S FRAME IS THE SHEET'S. gen_internal.js prints the fit it drew with when
 *    EDITOR_KEYS=1 (`VIEWPORT {...}`); internalFrame() must give the same numbers from
 *    the same folder, on every estate town. If a later change moves the fit in the
 *    generator and not in the module (or the reverse), the gate would pass or refuse a
 *    town on a frame nobody drew.
 *
 * 2. THE CLIP CUTS BOTH WAYS. A knot of five routes 1 km square, drawn well off the
 *    frame, makes the town RED when every matched point counts (--whole) and is not
 *    counted once the frame is known; the same knot at the anchor is RED either way.
 *    A clip that let the inside knot through would pass every crowded town.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR, load } = require('./_engine.js');

const AREAS = path.join(__dirname, 'fixtures', 'estate', 'Areas');
const SCORER = path.join(ENGINE_DIR, 'complexity_score.js');

function copyDir(t, from) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheet-frame-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of fs.readdirSync(from)) {
    const p = path.join(from, f);
    if (fs.statSync(p).isFile() && !f.endsWith('.svg')) fs.copyFileSync(p, path.join(dir, f));
  }
  return dir;
}

for (const town of fs.readdirSync(AREAS)) {
  const ref = path.join(AREAS, town, 'ci-reference');
  if (!fs.existsSync(path.join(ref, 'routes.json'))) continue;
  test(`${town}: the gate's frame is the viewport gen_internal.js draws with`, (t) => {
    const dir = copyDir(t, ref);
    fs.copyFileSync(path.join(ENGINE_DIR, 'gen_internal.js'), path.join(dir, 'gen_internal.js'));
    const r = spawnSync(process.execPath, [path.join(dir, 'gen_internal.js')], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, EDITOR_KEYS: '1', SKILL_ASSETS: ENGINE_DIR } });
    const line = (r.stderr || '').split('\n').find(l => l.startsWith('VIEWPORT '));
    assert.ok(line, 'gen_internal.js printed no VIEWPORT: ' + (r.stderr || '').slice(-400));
    const drawn = JSON.parse(line.slice('VIEWPORT '.length));
    const RJ = JSON.parse(fs.readFileSync(path.join(ref, 'routes.json'), 'utf8'));
    const fr = load('sheet_frame.js').internalFrame({ RJ, dir });
    assert.ok(fr, 'internalFrame() could not work the frame out');
    assert.deepStrictEqual(fr.viewport, drawn);
  });
}

// --- the clip, seen both ways, on March ----------------------------------------
const MARCH = path.join(AREAS, 'March', 'ci-reference');
const score = (dir, ...flags) => {
  const r = spawnSync(process.execPath, [SCORER, '--dir', dir, '--json', '--no-fail', ...flags], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

// Five existing routes each also run a lattice over a 1 km square centred `dKm` east of
// the anchor: 81 cells carrying five routes, K5 about 1.0 km2, over the red line of 0.8.
function withKnot(t, dKm) {
  const dir = copyDir(t, MARCH);
  const rj = JSON.parse(fs.readFileSync(path.join(dir, 'routes.json'), 'utf8'));
  const ll = JSON.parse(fs.readFileSync(path.join(dir, 'atco2ll.json'), 'utf8'))[rj.anchor];
  const kLon = 111.32 * Math.cos(ll[0] * Math.PI / 180);
  const pts = [];
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++)
    pts.push([ll[0] + (i * 0.111) / 111.32, ll[1] + (dKm + j * 0.111) / kLon]);
  const file = path.join(dir, 'routes_paths.json');
  const P = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const k of Object.keys(P.routes).slice(0, 5)) P.routes[k].pts = P.routes[k].pts.concat(pts);
  fs.writeFileSync(file, JSON.stringify(P));
  return dir;
}

test('a knot drawn off the frame is not counted, and it is when every point counts', (t) => {
  const dir = withKnot(t, 30);
  const framed = score(dir), whole = score(dir, '--whole');
  assert.strictEqual(framed.frame.source, 'routes.json');
  assert.ok(whole.metrics.K5 > 0.8, 'the knot did not make the whole count RED: K5 ' + whole.metrics.K5);
  assert.ok(framed.metrics.K5 < 0.8, 'the off-frame knot was counted: K5 ' + framed.metrics.K5);
  assert.ok(framed.frame.pointsShown < framed.frame.pointsMatched);
});

test('the same knot inside the frame is counted, and refuses', (t) => {
  const framed = score(withKnot(t, 0));
  assert.ok(framed.metrics.K5 > 0.8, 'the knot at the anchor was not counted: K5 ' + framed.metrics.K5);
  assert.strictEqual(framed.band, 'RED');
});

test('--frame gives the frame when there is no routes.json, and says so', (t) => {
  const dir = withKnot(t, 30);
  const rj = path.join(os.tmpdir(), 'frame-' + process.pid + '.json');
  fs.renameSync(path.join(dir, 'routes.json'), rj);
  t.after(() => fs.rmSync(rj, { force: true }));
  const bare = score(dir), framed = score(dir, '--frame', rj);
  assert.match(bare.frame.source, /^whole matched length/);
  assert.ok(bare.metrics.K5 > 0.8);
  assert.ok(framed.metrics.K5 < 0.8, 'the --frame clip did not apply: K5 ' + framed.metrics.K5);
});
