/*
 * arm_note.test.js — the hand-written externalNote under the external radial's
 * legend, and the rule that nothing else writes one (see arm_note.js).
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENGINE_DIR, load } = require('./_engine');

const { drawArmNote } = load('arm_note.js');

// A fixed-advance measure and a word wrapper, so the geometry is checkable by hand:
// 1mm per character, 1.5mm per bold character.
const measureText = (s, size, bold) => s.length * (bold ? 1.5 : 1);
const wrapMm = (text, width) => {
  const lines = []; let cur = '';
  for (const w of text.split(' ')) {
    const next = cur ? cur + ' ' + w : w;
    if (cur && next.length > width) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
};
const esc = s => s.replace(/&/g, '&amp;');
const draw = (args) => { const out = []; const ink = drawArmNote({ out: s => out.push(s), wrapMm, measureText, esc, ...args }); return { out, ink }; };

test('a hand-written note is one wrapped paragraph with no bold at all', () => {
  const { out, ink } = draw({ note: 'one two three', x: 5, y: 0, width: 8 });
  assert.deepStrictEqual(out, [
    '<text x="5" y="0.00" font-family="Arial" font-size="2.9" fill="#666">one two</text>',
    '<text x="5" y="3.60" font-family="Arial" font-size="2.9" fill="#666">three</text>',
  ]);
  assert.deepStrictEqual(ink, { maxX: 12, maxY: 5.6 });
});

// The real generator, on a copy of the fixture estate's March external. March's 56
// leads two spokes (Manea and Wisbech), which is what used to write the note by itself.
function marchExternal(mutate) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armnote-'));
  try {
    fs.cpSync(path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference'), tmp, { recursive: true });
    const f = path.join(tmp, 'routes.json');
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    mutate(d);
    fs.writeFileSync(f, JSON.stringify(d));
    const r = spawnSync(process.execPath, [path.join(ENGINE_DIR, 'gen_external_radial.js')],
      { cwd: tmp, encoding: 'utf8', env: { ...process.env, SKILL_ASSETS: ENGINE_DIR } });
    assert.strictEqual(r.status, 0, 'gen_external_radial.js failed: ' + r.stderr);
    return { d, svg: fs.readFileSync(path.join(tmp, 'external.svg'), 'utf8') };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('a route with two spokes gets no note of its own: unset draws what an empty note draws', () => {
  const unset = marchExternal(d => { delete d.externalNote; });
  assert.ok(unset.d.external.filter(b => b.route === '56').length > 1, 'March no longer has a route with two spokes');
  assert.doesNotMatch(unset.svg, /two arms/);
  assert.strictEqual(unset.svg, marchExternal(d => { d.externalNote = ''; }).svg);
});

test('a hand-written externalNote is still drawn on the sheet', () => {
  const { svg } = marchExternal(d => { d.externalNote = '56 splits at Wimblington.'; });
  assert.match(svg, /fill="#666">56 splits at Wimblington\.<\/text>/);
});
