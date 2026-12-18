'use strict';
/*
 * The outside sheet's badges stay on their own spoke (engine release 4, buses-data plan
 * item 18). A spoke's badges stack hubward from its box one pitch apart, and nothing asked
 * whether the spoke was long enough: Kidlington's Oxford spoke carries nine buses on an
 * 11-minute arm, and the seventh to ninth ran through the hub, 700 under it and 800 and
 * OX7 out on the Banbury arm, where they read as buses to Banbury. A column that does not
 * fit now wraps into rows across its line, and silent_faults.js badge-off-arm refuses a
 * sheet where a badge still lands off its spoke.
 *
 * On St Ives' estate fixture the March spoke, which runs to the top of the sheet, is given
 * every one of the town's nine routes: more than it can hold in one column.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR, load } = require('./_engine');
const { checkBuild } = load('silent_faults.js');

test('a spoke with more buses than its column holds keeps every badge on that spoke', (t) => {
  const ref = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'St Ives', 'ci-reference');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'badge-rows-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of fs.readdirSync(ref)) {
    const p = path.join(ref, f);
    if (fs.statSync(p).isFile() && !f.endsWith('.svg')) fs.copyFileSync(p, path.join(dir, f));
  }
  const file = path.join(dir, 'routes.json');
  const rj = JSON.parse(fs.readFileSync(file, 'utf8'));
  const march = rj.external.find(e => e.label === 'March');
  march.routes = Object.keys(rj.palette);
  fs.writeFileSync(file, JSON.stringify(rj));
  const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_external_radial.js')], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, SKILL_ASSETS: ENGINE_DIR } });
  assert.strictEqual(r.status, 0, (r.stderr || '').slice(-600));
  const c = checkBuild(dir).checks.find(x => x.id === 'badge-off-arm');
  assert.strictEqual(c.verdict, 'pass', JSON.stringify(c.findings));
  assert.ok(c.checked >= march.routes.length, `only ${c.checked} badges were found on spokes`);
});
