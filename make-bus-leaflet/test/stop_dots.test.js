'use strict';
/*
 * stop_dots — design.stopDotMaxM: a stop's dot is drawn only on a line that passes near
 * the stop (engine 1.2.19). A route has one drawn line, so a stop only its other version
 * calls at was drawn at the nearest point of a line that does not go there: 2.4 km out at
 * Loftus. Drawn on two real fixtures.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR } = require('./_engine');

const AREAS = path.join(__dirname, 'fixtures', 'estate', 'Areas');

/* The sheet, and its stop dots by ATCO code (EDITOR_KEYS writes the code beside each). */
function draw(t, town, { metres, stops, paths } = {}) {
  const from = path.join(AREAS, town, 'ci-reference');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-dots-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of fs.readdirSync(from)) if (fs.statSync(path.join(from, f)).isFile() && !f.endsWith('.svg')) fs.copyFileSync(path.join(from, f), path.join(dir, f));
  const edit = (name, fn) => { const f = path.join(dir, name), j = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; fn(j); fs.writeFileSync(f, JSON.stringify(j)); };
  if (metres) edit('routes.json', j => { j.design = { ...j.design, stopDotMaxM: metres }; });
  if (stops) edit('overrides.json', j => { j.internal = { ...j.internal, stops }; });
  if (paths) edit('routes_paths.json', j => paths(j.routes));
  const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_internal.js')], { cwd: dir, encoding: 'utf8', env: { ...process.env, SKILL_ASSETS: ENGINE_DIR, EDITOR_KEYS: '1' } });
  assert.strictEqual(r.status, 0, (r.stderr || '').slice(-600));
  const svg = fs.readFileSync(path.join(dir, 'internal.svg'), 'utf8'), dots = {};
  const RE = /<g data-kind="stop" data-key="([^"]+)"><circle cx="([\d.-]+)" cy="([\d.-]+)" r="0\.8"[^>]*\/><\/g>\n?/g;
  for (const m of svg.matchAll(RE)) dots[m[1]] = [+m[2], +m[3]];
  return { dots, rest: svg.replace(RE, '') };
}
const lines = town => JSON.parse(fs.readFileSync(path.join(AREAS, town, 'ci-reference', 'routes_paths.json'), 'utf8')).routes;

test('a dot goes to the next line that passes the stop, or goes, and nothing else on the sheet moves', (t) => {
  // March's 0500FMARC031 is on the 302's line, which draws it, and on the 56's. Say the 302 passes 400 m away.
  const shifted = R => { R['302'].stopT['0500FMARC031'].d = 400; };
  const was = draw(t, 'March', { paths: shifted }), now = draw(t, 'March', { metres: 75, paths: shifted }), a = '0500FMARC031';
  assert.ok(was.dots[a] && now.dots[a], 'the 56 still passes the stop, so it has a dot');
  const { [a]: before, ...restBefore } = was.dots, { [a]: after, ...restAfter } = now.dots;
  assert.notDeepStrictEqual(after, before, 'the dot is still on the 302');
  assert.deepStrictEqual(restAfter, restBefore);
  assert.strictEqual(now.rest, was.rest);
});

test('a stop no drawn line passes has no dot, and every other keeps its own', (t) => {
  const a = '040000001344';   // 79 m from the 102, the only route that lists it
  const lists = Object.values(lines('Beaconsfield')).filter(r => r.stopT[a]);
  assert.ok(lists.length === 1 && lists[0].stopT[a].d > 75, 'premise');
  const was = draw(t, 'Beaconsfield'), now = draw(t, 'Beaconsfield', { metres: 75 });
  const { [a]: before, ...rest } = was.dots;
  assert.ok(before, 'premise: it is drawn without the key');
  assert.deepStrictEqual(now.dots, rest);
  assert.strictEqual(now.rest, was.rest);
});

test('a stop somebody placed by hand is drawn where they put it, whatever its line does', (t) => {
  const at = draw(t, 'Beaconsfield', { metres: 75, stops: { '040000001344': { pos: { x: 100, y: 100 } } } }).dots['040000001344'];
  assert.deepStrictEqual(at, [100, 100]);
});
