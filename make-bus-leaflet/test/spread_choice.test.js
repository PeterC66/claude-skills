/*
 * spread_choice.js draws the external sheet with and without design.spokeSpread and keeps
 * the better (engine release 3, buses-data plan item 19). "Better" must count what lies
 * under the panels: in August 2026 the spread buried 62 pieces of artwork under the legend
 * while every other number improved (references/gotchas.md).
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./_engine.js');

const { compare, choose } = load('spread_choice.js');
const sheet = (o) => Object.assign({ drawn: true, silent: [], hard: 0, soft: 0 }, o);

test('a silent fault outweighs every defect count', () => {
  assert.strictEqual(compare(sheet({ hard: 9, soft: 40 }), sheet({ silent: ['spoke-under-panel'] })), -1);
});

test('artwork under the legend is hard, and outweighs any soft improvement', () => {
  // hard carries symbolsUnderLegend (quality_metrics.js); the spread that buries it loses
  assert.strictEqual(compare(sheet({ hard: 1, soft: 0 }), sheet({ hard: 0, soft: 30 })), 1);
});

test('a sheet that refused to draw something loses to one that did not, whatever the counts', () => {
  assert.strictEqual(compare(sheet({ hard: 3, soft: 9 }), sheet({ blocked: 1 })), -1);
});

test('a left-off help panel outweighs soft defects and no hard one', () => {
  assert.strictEqual(compare(sheet({ soft: 9 }), sheet({ noHelp: 1 })), -1);
  assert.strictEqual(compare(sheet({ hard: 1 }), sheet({ noHelp: 1 })), 1);
});

test('a sheet drawn with no room for the help panel is counted as having lost it, and blocks nothing', () => {
  const ref = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
  const rj = JSON.parse(fs.readFileSync(path.join(ref, 'routes.json'), 'utf8'));
  delete (rj.design || {}).howToUse;
  for (let i = 0; i < 8; i++) {   // spokes all round, as in howto_fit.test.js
    rj.external.push({ ...rj.external[0], label: 'Extra ' + i, bearing: i * 45 + 5, stops: ['Via ' + i, 'Extra ' + i] });
  }
  const v = choose(ref, rj);
  assert.deepStrictEqual([v.spread.noHelp, v.spread.blocked, v.plain.noHelp], [1, 0, 0], JSON.stringify(v));   // this crowd fits the panel unspread
});

test('soft decides only between sheets equal on the rest, and a tie is a tie', () => {
  assert.strictEqual(compare(sheet({ soft: 2 }), sheet({ soft: 3 })), -1);
  assert.strictEqual(compare(sheet({}), sheet({})), 0);
});

test('a drawing beats a failure to draw', () => {
  assert.strictEqual(compare(sheet({ hard: 5 }), { drawn: false, why: 'x' }), -1);
});

test('on March both are drawn, a choice is made, and nothing in the town is written', () => {
  const ref = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
  const before = fs.readdirSync(ref).map(f => f + ':' + fs.statSync(path.join(ref, f)).mtimeMs).join();
  const rj = JSON.parse(fs.readFileSync(path.join(ref, 'routes.json'), 'utf8'));
  const v = choose(ref, rj);
  assert.ok(v.plain.drawn && v.spread.drawn, JSON.stringify(v));
  assert.ok(['plain', 'spread'].includes(v.choice));
  assert.strictEqual(v.choice === 'spread', compare(v.spread, v.plain) < 0);
  assert.strictEqual(fs.readdirSync(ref).map(f => f + ':' + fs.statSync(path.join(ref, f)).mtimeMs).join(), before);
});

test('a drafted routes.json, which S3 has not stamped, is drawn both ways all the same', () => {
  // page.js refuses a public sheet with no publicSheet.generated, which `stage.js stamps`
  // writes into S4; the drafter chooses at S3. Ashorne's first trial drew neither.
  const ref = path.join(__dirname, 'fixtures', 'estate', 'Areas', 'March', 'ci-reference');
  const rj = JSON.parse(fs.readFileSync(path.join(ref, 'routes.json'), 'utf8'));
  rj.unreviewedDraft = true;
  rj.publicSheet = { page: 'busmaps.uk/march', release: '1.2.9' };
  const v = choose(ref, rj);
  assert.ok(v.plain.drawn && v.spread.drawn, JSON.stringify(v));
});
