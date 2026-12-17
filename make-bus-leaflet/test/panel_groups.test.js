/*
 * panel_groups.js — company headings in the Services list only where the column has the room
 * (St Ives, 17 December 2026: the headings pushed the numbered place list off the sheet).
 *
 * The rule is held on its own, and then through the real generator on March's fixture, because the
 * measuring draws the panel up to twice and must leave none of that ink behind.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR, load } = require('./_engine');
const { groupsFit, indexRows } = load('panel_groups.js');

// The panel's own rhythm, reduced to what the list reads: each gap is 5 mm.
const rhythm = { gapDown: () => 5, AIR_ABOVE_HEAD: 0, AIR_BELOW_HEAD: 0, CAP: 0.7 };
const FOOT = 187.6;
const fit = (plain, grouped, o = {}) => groupsFit({ names: 0, heads: [40], notesWaiting: false, footerTop: FOOT, ...o,
  measure: (g) => ({ endY: g ? grouped : plain, rhythm, x: 200, x1: 294 }) });

test('the headings are drawn where there is room, and not where the Key would meet the footer', () => {
  assert.strictEqual(fit(120, 145), true);
  assert.strictEqual(fit(160, 186), false);
});

test('a name the map could not print keeps its row: headings that would cost one are left off', () => {
  // 150 leaves 8 rows a column under the Key, 172 leaves 2.
  assert.deepStrictEqual([indexRows({ endY: 150, rhythm }, FOOT), indexRows({ endY: 172, rhythm }, FOOT)], [16, 4]);
  assert.strictEqual(fit(150, 172, { names: 4 }), true);
  assert.strictEqual(fit(150, 172, { names: 5 }), false);
  // Headings take nothing from a list that had no room for a fifth name either way.
  assert.strictEqual(fit(172, 172, { names: 9 }), true);
});

test('a company name too long for the column means no headings, rather than one off the page (Corbridge)', () => {
  assert.strictEqual(fit(120, 145, { heads: [40, 94] }), true);
  assert.strictEqual(fit(120, 145, { heads: [40, 116] }), false);
});

test('a note waiting for the space under the Key has it', () => {
  assert.strictEqual(fit(120, 145, { notesWaiting: true }), false);
});

const FIXTURE = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
function draw(panelGroups, keyRow, company) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panelgroups-'));
  try {
    fs.cpSync(FIXTURE, tmp, { recursive: true });
    const f = path.join(tmp, 'routes.json'), d = JSON.parse(fs.readFileSync(f, 'utf8'));
    delete d.panelGroups;
    if (panelGroups) d.panelGroups = panelGroups;
    if (keyRow) d.keyRow = keyRow;
    if (company) d.operators[0].name = company;
    fs.writeFileSync(f, JSON.stringify(d));
    const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_internal.js')],
      { cwd: tmp, encoding: 'utf8', env: { ...process.env, SKILL_ASSETS: ENGINE_DIR } });
    assert.strictEqual(r.status, 0, 'gen_internal.js failed: ' + r.stderr);
    return fs.readFileSync(path.join(tmp, 'internal.svg'), 'utf8');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

test('"ifRoom" draws exactly the grouped sheet where it fits and exactly the plain one where it does not', () => {
  const grouped = draw(true), plain = draw(null);
  assert.match(grouped, />DEWS COACHES</);
  assert.doesNotMatch(plain, />DEWS COACHES</);
  assert.ok(draw('ifRoom') === grouped, 'March has the room: the same bytes as a hand config that says true');
  const ROW = 8;   // the Key opened out until headings above it would push it into the footer
  assert.ok(draw('ifRoom', ROW) === draw(null, ROW), 'no room: the same bytes as no headings at all');
  const LONG = 'Stagecoach Cumbria and North Lancashire / Stagecoach North East';
  assert.ok(draw('ifRoom', null, LONG) === draw(null, null, LONG), 'one heading wider than the column: none');
});
