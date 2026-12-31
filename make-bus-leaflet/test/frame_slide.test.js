'use strict';
/*
 * frame_slide — internalRoads.fitAround.slide: the frame moves, at the same scale, to show
 * the whole of a route that never leaves the town (engine 1.2.22; St Ives' 300). The rule on
 * a page of its own first, then the drawn March sheet and the complexity gate's frame.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR, load } = require('./_engine.js');
const { frameSlide } = load('frame_slide.js');

// A page where 0.01 degree of latitude is 10 mm, so a [lat, lon] reads as [y, x] / 1000.
const at = (x, y) => [-y / 1000, x / 1000];
const proj = { XY: ([la, lo]) => [lo * 1000, -la * 1000], MX0: 6, MX1: 196, MY0: 30, MY1: 184 };
const box = (x0, y0, x1, y1) => ({ pts: [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)], contStart: false, contEnd: false });
const ask = (routes, stops = {}, over = {}) => frameSlide({ slide: { routes: Object.keys(routes), keep: Object.keys(stops), ...over },
  proj, atco2ll: stops, RP: { routes }, anchor: at(100, 100), halfKm: 0.5 });

test('the frame moves the least that brings the whole line 3 mm inside, and only that way', () => {
  assert.deepStrictEqual(ask({ 300: box(80, 16, 160, 110) }), { dx: 0, dy: 17, routes: ['300'] });
  assert.deepStrictEqual(ask({ 300: box(80, 60, 205, 110) }), { dx: -12, dy: 0, routes: ['300'] });
});

test('a route already whole, one that runs on past the roads fetched, and one too big for the sheet move nothing', () => {
  const still = { dx: 0, dy: 0, routes: [] };
  assert.deepStrictEqual(ask({ 1: box(80, 31, 160, 110) }), still);
  assert.deepStrictEqual(ask({ 1: { ...box(80, 16, 160, 110), contEnd: true } }), still);
  assert.deepStrictEqual(ask({ 1: box(80, 16, 160, 190) }), still);
});

test("the town centre's square and the hub never leave the sheet", () => {
  const dy = ask({ 1: box(80, -25, 160, 60) }).dy;
  assert.strictEqual(dy, 58, 'premise: with only the centre to hold it, it slides');
  assert.deepStrictEqual(ask({ 1: box(80, -60, 160, 60) }).routes, [], 'the square would be past the foot');
  assert.deepStrictEqual(ask({ 1: box(80, -25, 160, 60) }, {}, { hold: [at(100, 140)] }).routes, []);
});

test("a stop of the town's own at the edge gives way only for at least as many of its stops", () => {
  const r = { 61: box(20, 65, 178, 190) };                          // St Neots: 9 mm off the foot
  assert.deepStrictEqual(ask(r, { top: at(143, 45) }).dy, -9, 'a stop with room to spare holds nothing');
  assert.deepStrictEqual(ask(r, { top: at(143, 36) }).routes, [], 'one lost and none gained');
  assert.deepStrictEqual(ask(r, { top: at(143, 36), foot: at(120, 189) }).dy, -9, 'one lost and one gained');
});

test('a town route already whole is not cut to show another', () => {
  assert.deepStrictEqual(ask({ 5: box(40, 64, 160, 180), 6: box(60, 12, 120, 110) }).routes, []);
});

test('two routes are both shown where one slide does it, and the first keeps its place where it does not', () => {
  assert.deepStrictEqual(ask({ 61: box(2, 40, 120, 140), 62: box(20, 22, 120, 140) }), { dx: 7, dy: 11, routes: ['61', '62'] });
  assert.deepStrictEqual(ask({ 61: box(2, 40, 120, 140), 62: box(60, 40, 200, 140) }), { dx: 7, dy: 0, routes: ['61'] });
});

// --- on a drawn sheet ------------------------------------------------------------
const MARCH = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
function march(t, edit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-slide-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of fs.readdirSync(MARCH)) if (fs.statSync(path.join(MARCH, f)).isFile() && !f.endsWith('.svg')) fs.copyFileSync(path.join(MARCH, f), path.join(dir, f));
  const read = n => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
  const RJ = read('routes.json'), P = read('routes_paths.json');
  RJ.internalRoads = { ...RJ.internalRoads, fitAround: { radiusKm: 1.2, minHalfKm: 0.5 } };
  const before = load('sheet_frame.js').internalFrame({ RJ, dir });
  // A town service from the anchor to 5 mm past the frame's edge: north, wherever that is on this sheet.
  const r = Object.keys(P.routes)[0], ll = read('atco2ll.json')[RJ.anchor];
  const past = p => { const [x, y] = before.XY(p); return Math.max(before.MX0 - x, x - before.MX1, before.MY0 - y, y - before.MY1); };
  let end = ll; while (past(end) < 5) end = [end[0] + 0.0005, end[1]];
  P.routes[r] = { ...P.routes[r], pts: [ll, end], edges: [null], contStart: false, contEnd: false };
  RJ.internalRoads.fitAround.slide = { routes: [r], keep: [] };
  if (edit) edit(RJ, dir, before);
  fs.writeFileSync(path.join(dir, 'routes.json'), JSON.stringify(RJ));
  fs.writeFileSync(path.join(dir, 'routes_paths.json'), JSON.stringify(P));
  return { dir, RJ, before, path: P.routes[r] };
}

test('the gate and the generator draw the same slid frame, at the same scale', t => {
  const { dir, RJ, before, path: line } = march(t);
  const after = load('sheet_frame.js').internalFrame({ RJ, dir });
  assert.ok(!line.pts.every(before.inFrame), 'premise: the line is cut off');
  assert.ok(line.pts.every(after.inFrame), 'the line is whole');
  assert.strictEqual(after.viewport.sc, before.viewport.sc);
  const g = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_internal.js')], { cwd: dir, encoding: 'utf8', env: { ...process.env, SKILL_ASSETS: ENGINE_DIR, EDITOR_KEYS: '1' } });
  const said = (g.stderr || '').split('\n').find(l => l.startsWith('VIEWPORT '));
  assert.ok(said, (g.stderr || '').slice(-400));
  assert.deepStrictEqual(JSON.parse(said.slice(9)), after.viewport);
  assert.match(g.stderr, /^frame: moved .* to show the whole of /m);
});

test('a frame somebody froze by hand is not moved', t => {
  const { dir, RJ, before } = march(t, (_, d, b) => fs.writeFileSync(path.join(d, 'overrides.json'), JSON.stringify({ internal: { viewport: b.viewport } })));
  assert.deepStrictEqual(load('sheet_frame.js').internalFrame({ RJ, dir }).viewport, before.viewport);
});
