'use strict';
/*
 * The parallel ribbon (engine release 4, buses-data plan item 18): different routes that
 * share a road drawn as touching lines in their own colours. Peter chose it from the
 * prototypes on 18 December 2026, which found four faults in the styled bundle and one
 * more on looking at Harpenden's sheet. Each is a property here, on real fixtures.
 *
 * On St Ives' estate fixture, with B and A, and 9, 5A and 69, declared as parallel
 * families (the families the finder gives there) and the 9 given a dashed tier:
 *   1. A RIBBON TAKES ITS WIDTH. Where the two ribbons run side by side their lanes are
 *      further apart than one pitch (Harpenden: the 610/366/45 ribbon covered its
 *      neighbours' lanes).
 *   2. A MEMBER'S DASH IS KEPT on the ribbon (Grendon's 41B, Wisbech's X46 read as
 *      regular buses).
 *   3. DECLARING THE FAMILIES DOES NOT CHANGE WHO STARTS AND FINISHES AT THE ANCHOR: the
 *      Key's row names the same routes with and without them (Huntingdon's 9, 305, 401
 *      and 904 dropped out; here engine 1.2.9 drops the 5A).
 * On March, a knot of routes at the anchor:
 *   4. THE GATE COUNTS A PARALLEL RIBBON BY ITS WIDTH: two pairs bundled plainly leave the
 *      knot under the congestion line, the same pairs as parallel ribbons do not.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR } = require('./_engine');

const AREAS = path.join(__dirname, 'fixtures', 'estate', 'Areas');

function copyDir(t, from) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styled-ribbon-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of fs.readdirSync(from)) {
    const p = path.join(from, f);
    if (fs.statSync(p).isFile() && !f.endsWith('.svg')) fs.copyFileSync(p, path.join(dir, f));
  }
  return dir;
}
const edit = (dir, fn) => { const f = path.join(dir, 'routes.json'); const rj = JSON.parse(fs.readFileSync(f, 'utf8')); fn(rj); fs.writeFileSync(f, JSON.stringify(rj)); };

function draw(t, families) {
  const dir = copyDir(t, path.join(AREAS, 'St Ives', 'ci-reference'));
  edit(dir, rj => {
    rj.design.anchorEndsKey = true;
    if (!families) return;
    rj.internalCorridors = { B: { routes: ['A'], style: 'parallel' }, 9: { routes: ['5A', '69'], style: 'parallel' } };
    rj.frequency['9'] = 'sparse';
    rj.design.frequencyTiers.sparse = { mm: 1.2, dash: '2.4 2.2' };
  });
  const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_internal.js')], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, EDITOR_KEYS: '1', DBG_LANES: '1', SKILL_ASSETS: ENGINE_DIR } });
  assert.strictEqual(r.status, 0, (r.stderr || '').slice(-600));
  const rj = JSON.parse(fs.readFileSync(path.join(dir, 'routes.json'), 'utf8'));
  return { svg: fs.readFileSync(path.join(dir, 'internal.svg'), 'utf8'), err: r.stderr, gap: (rj.internalRoads && rj.internalRoads.gap) || 2.8 };
}
const anchorRow = svg => (svg.match(/>([^<]* start[s]? and finish(?:es)? here)</) || [])[1];

test('on St Ives, a ribbon takes its width, a member keeps its dash, and the Key row is unchanged', (t) => {
  const plain = draw(t, false), styled = draw(t, true);

  // 1. two ribbon lanes side by side sit more than one pitch apart
  const steps = [];
  for (const l of styled.err.split('\n')) {
    const m = l.match(/^LANE (\S+)\tseg=\d+\t.*\tbundle=\[([^\]]*)\]\tk=(\d+)\tso=(-?[\d.]+)/);
    if (!m) continue;
    const bundle = m[2].split(',');
    if (bundle.length === 2 && bundle.includes('B') && bundle.includes('9') && m[1] === 'B') steps.push(Math.abs(+m[4]) * 2);
  }
  assert.ok(steps.length, 'no segment where the B and 9 ribbons run side by side');
  assert.ok(Math.max(...steps) > styled.gap + 0.5, `the two ribbons are ${Math.max(...steps).toFixed(2)} mm apart, one pitch is ${styled.gap}`);

  // 2. the 9's strip on its ribbon carries its dash, over a white underlay
  const strip = styled.svg.match(/data-kind="shared" data-key="9\/9"[^>]*>\s*<path[^>]*>/);
  assert.ok(strip, 'no ribbon strip for the 9');
  assert.match(strip[0], /stroke-dasharray="2\.4 2\.2"/);
  assert.match(styled.svg, /data-key="9\/_under"/);

  // 3. the Key's anchor row names the same routes with the families as without them
  assert.ok(anchorRow(plain.svg), 'the plain sheet has no "start and finish here" row');
  assert.strictEqual(anchorRow(styled.svg), anchorRow(plain.svg));
});

// 4. the gate, on March: six routes knotted at the anchor, two pairs of them bundled
const SCORER = path.join(ENGINE_DIR, 'complexity_score.js');
function knot(t, style) {
  const dir = copyDir(t, path.join(AREAS, 'March', 'ci-reference'));
  const rj = JSON.parse(fs.readFileSync(path.join(dir, 'routes.json'), 'utf8'));
  const ll = JSON.parse(fs.readFileSync(path.join(dir, 'atco2ll.json'), 'utf8'))[rj.anchor];
  const kLon = 111.32 * Math.cos(ll[0] * Math.PI / 180);
  const pts = [];
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) pts.push([ll[0] + (i * 0.111) / 111.32, ll[1] + (j * 0.111) / kLon]);
  const file = path.join(dir, 'routes_paths.json');
  const P = JSON.parse(fs.readFileSync(file, 'utf8'));
  const six = Object.keys(P.routes).slice(0, 6);
  assert.strictEqual(six.length, 6);
  for (const k of six) P.routes[k].pts = P.routes[k].pts.concat(pts);
  fs.writeFileSync(file, JSON.stringify(P));
  const fam = (a, b) => (style ? { routes: [b], style } : [b]);
  edit(dir, x => { x.internalCorridors = { [six[0]]: fam(six[0], six[1]), [six[2]]: fam(six[2], six[3]) }; });
  const r = spawnSync(process.execPath, [SCORER, '--dir', dir, '--json', '--no-fail'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).metrics;
}

test('the gate counts a parallel ribbon by the lanes it takes, a plain or alternate bundle as one', (t) => {
  const plain = knot(t, null), alternate = knot(t, 'alternate'), parallel = knot(t, 'parallel');
  assert.ok(plain.K5 < 0.5, 'four lines in the knot counted as crowded: K5 ' + plain.K5);
  assert.strictEqual(alternate.K5, plain.K5);
  assert.ok(parallel.K5 > 0.8, 'two ribbons and two lines (about 5.2 lanes) not counted as crowded: K5 ' + parallel.K5);
  assert.strictEqual(parallel.R, plain.R, 'R counts a ribbon once, as it counts any family');
});
