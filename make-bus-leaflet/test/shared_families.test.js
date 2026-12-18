'use strict';
/*
 * shared_families.js — the routes that share a road, found as Peter judged them (engine
 * release 4, buses-data plan item 18; the prototypes are buses-data Development Docs/
 * bundling-prototypes_2026-12-18/).
 *
 * The rule on small co-running tables, one property per clause of it, and then the
 * finder on a real fixture, measuring with corun.js over sheet_frame.js's frame. On the
 * eleven prototype places the finder gave the families on Peter's sheets for ten, and on
 * Cleveleys kept the tram apart (the buses-data record says so); those builds are on the
 * laptop, so the fixture here pins the same measurement on a town CI holds.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR, load } = require('./_engine');
const { findFamilies, MIN_MM, MIN_FRAC, CAP } = load('shared_families.js');

// A table: each route `len` mm in the frame in 1 mm segments, co-running with `with`
// over the first `shared[w]` mm. Segments off the frame are added with f: 0.
function table(spec) {
  const T = {};
  for (const [r, s] of Object.entries(spec)) {
    T[r] = [];
    for (let i = 0; i < s.len; i++) {
      const w = Object.entries(s.with || {}).filter(([, mm]) => i < mm).map(([x]) => x);
      T[r].push({ i, L: 1, f: 1, w });
    }
    for (let i = 0; i < (s.off || 0); i++) T[r].push({ i: s.len + i, L: 1, f: 0, w: Object.keys(s.with || {}) });
  }
  return T;
}
const bus = rs => Object.fromEntries(rs.map(r => [r, '3']));
const fams = out => out.families.map(g => g.slice().sort()).sort();

test('two routes along one road for long enough are one family', () => {
  const T = table({ A: { len: 100, with: { B: 60 } }, B: { len: 80, with: { A: 60 } } });
  assert.deepStrictEqual(fams(findFamilies({ table: T, modes: bus(['A', 'B']) })), [['A', 'B']]);
});

test(`a shared stretch under ${MIN_MM} mm is no family, however much of the route it is`, () => {
  const T = table({ A: { len: 30, with: { B: MIN_MM - 1 } }, B: { len: 30, with: { A: MIN_MM - 1 } } });
  assert.deepStrictEqual(findFamilies({ table: T, modes: bus(['A', 'B']) }).families, []);
});

test(`a shared stretch under ${MIN_FRAC * 100}% of the shorter route is no family`, () => {
  // 40 mm shared of 200 and 120: 40 < 0.35 x 120
  const T = table({ A: { len: 200, with: { B: 40 } }, B: { len: 120, with: { A: 40 } } });
  assert.deepStrictEqual(findFamilies({ table: T, modes: bus(['A', 'B']) }).families, []);
});

test('the shared length is the SHORTER of the two as each measures it', () => {
  // A says it runs 60 mm beside B; B says 20. The pair is judged on 20.
  const T = table({ A: { len: 100, with: { B: 60 } }, B: { len: 30, with: { A: 20 } } });
  assert.deepStrictEqual(findFamilies({ table: T, modes: bus(['A', 'B']) }).families, []);
});

test('only what the frame shows counts', () => {
  const T = table({ A: { len: 10, off: 200, with: { B: 10 } }, B: { len: 10, off: 200, with: { A: 10 } } });
  assert.deepStrictEqual(findFamilies({ table: T, modes: bus(['A', 'B']) }).families, []);
});

test('complete linkage: A with B and B with C on different roads is not A, B and C', () => {
  const T = table({
    A: { len: 100, with: { B: 60 } },
    B: { len: 100, with: { A: 60, C: 60 } },
    C: { len: 100, with: { B: 60 } },
  });
  const f = findFamilies({ table: T, modes: bus(['A', 'B', 'C']) }).families;
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].length, 2);
});

test(`a family holds at most ${CAP} units`, () => {
  const rs = ['A', 'B', 'C', 'D', 'E', 'F'];
  const spec = {};
  for (const r of rs) spec[r] = { len: 100, with: Object.fromEntries(rs.filter(x => x !== r).map(x => [x, 90])) };
  const f = findFamilies({ table: table(spec), modes: bus(rs) }).families;
  assert.ok(f.every(g => g.length <= CAP), JSON.stringify(f));
  assert.strictEqual(Math.max(...f.map(g => g.length)), CAP);
});

test('never a tram with a bus, and never a route whose mode is unknown (Cleveleys)', () => {
  const T = table({ Tram: { len: 100, with: { '1': 80 } }, '1': { len: 100, with: { Tram: 80 } } });
  assert.deepStrictEqual(findFamilies({ table: T, modes: { Tram: '0', '1': '3' } }).families, []);
  assert.deepStrictEqual(findFamilies({ table: T, modes: { Tram: '3' } }).families, []);
  assert.deepStrictEqual(fams(findFamilies({ table: T, modes: { Tram: '3', '1': '3' } })), [['1', 'Tram']]);
});

test('a variant family is one unit, measured as one', () => {
  // 12 and N12 are one line. Each runs 40 mm beside 14 and 14 runs 50 beside them, so
  // the unit shares 80 and 14 50: judged on 50, over 35% of 14's 100. 12 alone would not be.
  const T = table({
    12: { len: 100, with: { 14: 40 } }, N12: { len: 100, with: { 14: 40 } },
    14: { len: 100, with: { 12: 50, N12: 50 } },
  });
  for (const s of T.N12) s.i += 1000;                            // its own segments, after 12's
  const out = findFamilies({ table: T, units: { N12: '12' }, modes: bus(['12', '14']) });
  assert.deepStrictEqual(fams(out), [['12', '14']]);
  assert.strictEqual(out.inFrameMm['12'], 200);
});

// The finder and gen_internal.js share corun.js, so "co-runs" means one thing on both. Pin
// the distance itself: a sheet measured at any other width is a different sheet.
test('two lines co-run within the generator\'s 2.4 mm, and not beyond it', () => {
  const CRN = load('corun.js');
  const cfg = CRN.corunConfig({}, {});
  const line = (y) => ({ P: [[0, y], [10, y], [20, y], [30, y]] });
  const runs = (gap) => {
    const { MEMR } = CRN.coRunTable(['A', 'B'], { A: line(0), B: line(gap) }, cfg);
    return Object.values(MEMR.A).every(here => here.includes('B'));
  };
  assert.strictEqual(cfg.CD, 2.4);
  assert.strictEqual(runs(2.0), true, '2.0 mm apart is one road');
  assert.strictEqual(runs(3.0), false, '3.0 mm apart is two roads');
});

// The finder on a real town: St Ives' estate fixture, measured over its own frame.
test('on St Ives the finder measures the sheet the generator draws, and finds its families', (t) => {
  const ref = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'St Ives', 'ci-reference');
  const rj = JSON.parse(fs.readFileSync(path.join(ref, 'routes.json'), 'utf8'));
  const input = path.join(os.tmpdir(), 'shared-families-' + process.pid + '.json');
  t.after(() => fs.rmSync(input, { force: true }));
  fs.writeFileSync(input, JSON.stringify({ order: rj.routeOrder, variants: {}, modes: bus(rj.routeOrder) }));
  const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'shared_families.js'), '--dir', ref,
    '--frame', path.join(ref, 'routes.json'), '--input', input, '--json'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(fams(JSON.parse(r.stdout)), [['300', '302'], ['301', '9'], ['5A', '69'], ['A', 'B']]);
});
