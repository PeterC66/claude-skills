'use strict';
/*
 * named_stops — routes.json `namedStops`: a park and ride's name beside its dot (engine
 * 1.2.22). Drawn on the March fixture, by giving an ordinary stop of its a name.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR, load } = require('./_engine.js');
const { nameStops } = load('named_stops.js');
const { Labeller } = (m => ({ Labeller: m.Labeller || m }))(load('labeller.js'));

const MARCH = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
function draw(t, namedStops) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'named-stops-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of fs.readdirSync(MARCH)) if (fs.statSync(path.join(MARCH, f)).isFile() && !f.endsWith('.svg')) fs.copyFileSync(path.join(MARCH, f), path.join(dir, f));
  const f = path.join(dir, 'routes.json'), j = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (namedStops) j.namedStops = namedStops;
  fs.writeFileSync(f, JSON.stringify(j));
  const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_internal.js')], { cwd: dir, encoding: 'utf8', env: { ...process.env, SKILL_ASSETS: ENGINE_DIR } });
  assert.strictEqual(r.status, 0, (r.stderr || '').slice(-600));
  return fs.readFileSync(path.join(dir, 'internal.svg'), 'utf8');
}

test('a drawn stop is named once however many stops the place has, and a stop with no dot is not', t => {
  const svg = draw(t, [{ label: 'March Park and Ride', stops: ['0500FMARC031', '0500FMARC031'] }, { label: 'Nowhere Park and Ride', stops: ['0500NOWHERE'] }]);
  assert.strictEqual(svg.split('>March Park and Ride<').length, 2);
  assert.ok(!svg.includes('Nowhere'));
});

test('no namedStops, or none, changes nothing', t => {
  assert.strictEqual(draw(t, []), draw(t, null));
});

// The seat, on a sheet of one line: a stop on a wide road running east.
function seat({ block } = {}) {
  const LAB = new Labeller({ page: [297, 210], frame: { x0: 6, y0: 30, x1: 196, y1: 184 } });
  if (block) LAB.block(block, 'a box');
  const out = [], kept = [], queued = [];
  nameStops({ named: [{ label: 'St Ives Park and Ride', stops: ['a'] }], ticks: { a: [100, 100] }, LAB, Labeller,
    svg: '<path d="M20 100L180 100" fill="none" stroke="#E69F00" stroke-width="5"/>', colours: { A: '#e69f00' },
    out: s => out.push(s), reserve: (...b) => kept.push(b), placeLabel: (...a) => queued.push(a) });
  return { out: out.join(''), kept, queued, printed: LAB.printed };
}

test('the name is seated off the line and its space is claimed for what is drawn after', () => {
  const { out, kept, queued } = seat();
  assert.match(out, />St Ives Park and Ride</);
  assert.strictEqual(queued.length, 0);
  assert.strictEqual(kept.length, 1);
  const [, y0, , y1] = kept[0];
  assert.ok(y1 <= 97.5 || y0 >= 102.5, `the box ${kept[0]} is on the line`);
});

test('no leader line of a label placed later runs through the name', () => {
  // A point whose near spots are all taken, so its label stands off on a leader.
  const leader = printed => {
    const L = new Labeller({ page: [297, 210], frame: { x0: 6, y0: 30, x1: 196, y1: 184 } });
    L.block([95, 95, 105, 105]); L.printed.push(...printed);
    L.add({ id: 'p', at: [100, 100], text: 'Bob Eccles Pavillion', size: 2.5, wrap: false });
    const m = /<path d="M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)"/.exec(L.svg());
    return m && m.slice(1).map(Number);
  };
  const [x0, y0, x1, y1] = leader([]), x = (x0 + x1) / 2, y = (y0 + y1) / 2;
  const name = [x - 0.4, y - 0.4, x + 0.4, y + 0.4], next = leader([name]);
  assert.notDeepStrictEqual(next, [x0, y0, x1, y1], 'the leader still runs through the name');
  assert.strictEqual(seat().printed.length, 1);
});

test('a caption that must be printed is never printed over the name, even with nowhere clean to go', () => {
  const L = new Labeller({ page: [297, 210], frame: { x0: 6, y0: 30, x1: 196, y1: 184 } }), name = [101, 97, 140, 103];
  L.block([6, 30, 196, 184]); L.printed.push(name);   // no clean spot anywhere: only the relaxed pass can seat it
  L.add({ id: 'term:x', at: [100, 100], text: 'to Askham Bryan', size: 2.7, wrap: false, mustPlace: true });
  const [r] = L.solve();
  assert.ok(r.placed, 'the caption was dropped');
  assert.ok(r.b[2] <= name[0] || r.b[0] >= name[2] || r.b[3] <= name[1] || r.b[1] >= name[3], `the caption ${r.b} is on the name`);
});

test('with no clear spot the name joins the point labels, which can number it', () => {
  const { out, kept, queued } = seat({ block: [6, 30, 196, 184] });
  assert.strictEqual(out, '');
  assert.strictEqual(kept.length, 0);
  assert.strictEqual(queued[0][2], 'St Ives Park and Ride');
});
