/*
 * A searched note with no room on the map, drawn by the REAL generator (busmaps Wisbech, 13 December 2026).
 *
 * note_place.test.js holds each rule on a blank page. What it cannot see is gen_internal.js's wiring: that the
 * Key is told to close up (KEY_LIFT), and that the dry run which measures the panel leaves no ink behind. The
 * first cut of this fix left a second set of Services badges in the SVG, and only silent_faults.js, on two real
 * towns, noticed. No stored map has a searched note, so no byte gate runs any of this.
 *
 * The town is March's fixture with the whole map claimed, so the note cannot go there, and its Services rows
 * opened out until the Key ends too low for the note, as Wisbech's did.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR } = require('./_engine');

const GEN = path.join(ENGINE_DIR, 'gen_internal.js');
const FIXTURE = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
const NOTE = { text: 'Also serving March, not on this map:', size: 2.6, w: 70,
  then: [{ text: 'Dial-a-Ride (FACT), a pre-booked door-to-door minibus: members only, join first, 01354 661234', size: 2.4 }] };

function draw(panelRow, withNote) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'noteunderkey-'));
  try {
    fs.cpSync(FIXTURE, tmp, { recursive: true });
    const f = path.join(tmp, 'routes.json'), d = JSON.parse(fs.readFileSync(f, 'utf8'));
    d.panelRow = panelRow;
    // The whole map is spoken for: the fixture's own river, its name's claim stretched over the frame.
    d.design.featureLabelAuto = false;
    d.features = [{ key: 'river', type: 'river', label: 'River Nene', labelPos: { x: 20, y: 180 }, labelReserve: [6, 26, 196, 190] }];
    if (withNote) d.mapNotes = [NOTE];
    fs.writeFileSync(f, JSON.stringify(d));
    const r = spawnSync(process.execPath, [GEN], { cwd: tmp, encoding: 'utf8', env: { ...process.env, SKILL_ASSETS: ENGINE_DIR } });
    assert.strictEqual(r.status, 0, 'gen_internal.js failed: ' + r.stderr);
    return { svg: fs.readFileSync(path.join(tmp, 'internal.svg'), 'utf8'), err: r.stderr };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
const at = (svg, words) => { const m = new RegExp('<text x="([\\d.]+)" y="([\\d.]+)"[^>]*>' + words).exec(svg); assert.ok(m, words + ' is not on the sheet'); return { x: +m[1], y: +m[2] }; };
const panelBadges = (svg) => [...svg.matchAll(/<(?:circle cx|rect x)="(2\d\d[\d.]*)"[^>]*stroke-width="0.7"/g)].length;

const ROW = 16.4;   // the Key's last row at 175.7: 8 mm of note, 5 of air, and the plate at 187.6
test('the Key closes up and the note goes under it, not over the map', () => {
  const bare = draw(ROW, false), noted = draw(ROW, true);
  const key = at(bare.svg, 'Limited'), up = at(noted.svg, 'Limited'), head = at(noted.svg, 'Also serving March');
  assert.ok(up.y < key.y - 0.5, `the Key's last row rose, ${key.y} -> ${up.y}`);
  assert.strictEqual(head.x, 200, 'the note is in the panel column');
  assert.ok(head.y >= up.y + 5, `and under the Key: ${head.y} below ${up.y}`);
  assert.doesNotMatch(noted.err, /over whatever is there/);
});

test('measuring the panel draws nothing: each Services badge is on the sheet once', () => {
  assert.strictEqual(panelBadges(draw(ROW, true).svg), panelBadges(draw(ROW, false).svg));
});
