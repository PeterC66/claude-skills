'use strict';
// estate_freeze_board.js: which maps the estate freeze covers, and the two clauses
// tools/prove-red-status.js cannot reach offline -- the S6 limit (it needs the live
// published list) and the S6 claims owed clock (it needs a register). The quality
// ratchet is proved through status.js itself in prove-red-status.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('./_engine.js').load('estate_freeze_board.js');
const C = require('./_engine.js').load('s6_claims.js');
const L = require('./_engine.js').load('s6_stale_limit.js');

function tree({ freeze, maps = {} }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'freeze-board-'));
  if (freeze !== undefined) fs.writeFileSync(path.join(root, F.FILE), freeze);
  for (const [name, builtAt] of Object.entries(maps)) {
    const dir = path.join(root, 'Areas', name, 'ci-reference');
    fs.mkdirSync(dir, { recursive: true });
    if (builtAt !== null) fs.writeFileSync(path.join(dir, 'build-meta.json'), JSON.stringify({ builtAt }));
  }
  return root;
}
const mapsOf = (root, names) => names.map(name => ({ name, dir: path.join(root, 'Areas', name) }));

test('no freeze file: nothing is frozen, and nothing is said', () => {
  const root = tree({ maps: { A: '2026-10-01T00:00:00Z' } });
  const fr = F.readFreeze(root);
  assert.deepStrictEqual(fr, { on: false });
  assert.strictEqual(F.frozenNames(fr, mapsOf(root, ['A'])).size, 0);
  assert.deepStrictEqual(F.lines(fr, []), []);
});

test('an unparseable or undated freeze file freezes nothing and SAYS so', () => {
  for (const text of ['{ nope', '{"note":"no since"}']) {
    const fr = F.readFreeze(tree({ freeze: text }));
    assert.strictEqual(fr.on, false);
    assert.match(fr.warning, /NOT treated as frozen/);
    assert.match(F.lines(fr, []).join('\n'), /ESTATE FREEZE NOT APPLIED/);
  }
});

test('a map is frozen only when its build date is readable and before `since`', () => {
  const root = tree({ freeze: '{"since":"2026-11-29"}', maps: { Old: '2026-10-01T00:00:00Z', New: '2026-11-29T08:00:00Z', Undated: null } });
  const fr = F.readFreeze(root);
  assert.deepStrictEqual([...F.frozenNames(fr, mapsOf(root, ['Old', 'New', 'Undated']))], ['Old']);
});

test('S6 limit: an overdue frozen map moves out of `overdue`, and the limit is no longer red', () => {
  const m = L.judge({ places: [{ name: 'Old', s6Stale: true, s6StaleSince: '2026-11-01', s6: 'x' }, { name: 'New', s6Stale: true, s6StaleSince: '2026-11-01', s6: 'y' }],
    published: [{ name: 'Old' }, { name: 'New' }], today: '2026-12-20' });
  assert.strictEqual(m.overdue.length, 2);
  const held = F.applyToS6Limit(m, new Set(['Old']));
  assert.deepStrictEqual(held, [{ section: 'S6 limit', map: 'Old' }]);
  assert.deepStrictEqual(m.overdue.map(x => x.map), ['New']);
  assert.strictEqual(L.isRed(m), true, 'the unfrozen map still reddens it');
  F.applyToS6Limit(m, new Set(['New']));
  assert.strictEqual(L.isRed(m), false);
});

test('S6 claims: a waiting fact past its limit on a frozen map is held back, on any other map it is red', () => {
  const verdict = { red: false, register: { owed: [{ id: 'F1', map: 'Old', route: '9', state: 'waiting', decidedOn: '2026-10-01' }] } };
  const s6 = { verdict, error: null, today: '2026-12-20' };
  assert.strictEqual(C.isRed(s6), true, 'without the freeze the fixture is red, so the green below means something');
  assert.strictEqual(C.isRed({ ...s6, frozen: new Set(['Old']) }), false);
  assert.strictEqual(C.isRed({ ...s6, frozen: new Set(['Other']) }), true);
  assert.deepStrictEqual(F.heldOwed(s6, new Set(['Old'])), [{ section: 'S6 claims', map: 'Old (F1)' }]);
  const out = []; C.printSection({ ...s6, frozen: new Set(['Old']) }, l => out.push(l));
  assert.match(out.join('\n'), /F1 \(Old\) FROZEN \(not red\)/);
  assert.doesNotMatch(out.join('\n'), /RED F1/);
});
