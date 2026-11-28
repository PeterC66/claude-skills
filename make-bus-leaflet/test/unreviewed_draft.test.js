/*
 * unreviewed_draft.test.js — routes.json `unreviewedDraft: true` makes a sheet say what
 * it is, on both generators, and is inert where it is absent.
 *
 * WHY. On the Phase 1 zero-touch trial (buses-data, 2026-11-28) every one of the twenty
 * unattended sheet pairs credited a bustimes.org cross-check that never ran, and none
 * carried the "unreviewed draft" watermark draft_town.py's docstring had promised since
 * August. Twelve of those pairs told a reader something false. The key is page.js's
 * `draftWatermark` and `DRAFT_SOURCES_NOTE`, read by gen_internal.js and
 * gen_external_radial.js.
 *
 * WHAT IS ASSERTED. Each generator, run on the fixture estate's March pack with the key
 * set, drops the cross-check claim, prints the draft note and draws the watermark LAST
 * (immediately before </svg>, so nothing is drawn over it). With the key absent or
 * false the output is the committed sheet byte for byte — the gate status.js runs over
 * the estate says the same, and this is the case it would say it for.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR } = require('./_engine');

const FIXTURE = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
const { draftWatermark, DRAFT_SOURCES_NOTE } = require(path.join(ENGINE_DIR, 'page.js'));

function run(gen, sheet, mutate) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unreviewed-'));
  try {
    fs.cpSync(FIXTURE, tmp, { recursive: true });
    if (mutate) {
      const f = path.join(tmp, 'routes.json');
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      mutate(d);
      fs.writeFileSync(f, JSON.stringify(d));
    }
    const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, gen)], { cwd: tmp, encoding: 'utf8',
      env: { ...process.env, SKILL_ASSETS: ENGINE_DIR, LEAFLET_DIR: tmp } });
    assert.strictEqual(r.status, 0, gen + ' failed: ' + r.stderr);
    return fs.readFileSync(path.join(tmp, sheet + '.svg'), 'utf8');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const norm = s => s.replace(/\r\n/g, '\n');

test('the watermark is nothing when the key is absent or false, and a group when it is set', () => {
  assert.strictEqual(draftWatermark(undefined), '');
  assert.strictEqual(draftWatermark(false), '');
  const wm = draftWatermark(true);
  assert.match(wm, /^<g [^>]*rotate\(-24 148\.50 105\.00\)/);
  assert.match(wm, />UNREVIEWED DRAFT</);
  assert.ok(wm.endsWith('</g>'));
});

for (const [gen, sheet] of [['gen_internal.js', 'internal'], ['gen_external_radial.js', 'external']]) {
  test(`${gen}: with unreviewedDraft the footer drops the cross-check claim and the watermark is drawn last`, () => {
    const svg = run(gen, sheet, d => { d.unreviewedDraft = true; });
    assert.ok(!/cross-checked/.test(svg), 'the footer still claims a bustimes.org cross-check');
    assert.ok(svg.includes('NOT yet checked against bustimes.org'), 'the draft note is not in the footer');
    const wm = draftWatermark(true);
    assert.ok(svg.trimEnd().endsWith(wm + '\n</svg>') || svg.trimEnd().endsWith(wm + '</svg>'),
      'the watermark is not the last thing drawn');
  });

  test(`${gen}: absent or false, the sheet is the committed one byte for byte`, () => {
    const committed = norm(fs.readFileSync(path.join(FIXTURE, sheet + '.svg'), 'utf8'));
    assert.strictEqual(norm(run(gen, sheet)), committed);
    assert.strictEqual(norm(run(gen, sheet, d => { d.unreviewedDraft = false; })), committed);
  });
}

test('the draft note is one sentence a reader can act on, with no cross-check claim in it', () => {
  assert.ok(!/cross-checked/.test(DRAFT_SOURCES_NOTE));
  assert.match(DRAFT_SOURCES_NOTE, /Open Government Licence v3\.0/);
});
