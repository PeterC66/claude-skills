/*
 * frame_gaps — design.gapExits (buses-data OA-515, OA-519).
 *
 * OPT-IN, absent => byte-identical, so the byte gates run only the OFF path, and
 * neither estate fixture has a route that leaves the frame between two of its
 * in-frame stops. What is held here is the rule: a break is found only inside the
 * drawn span, each is recorded pointing OUT of the frame, breaks become events in
 * exit/re-entry pairs with a pair closer than the cluster distance dropped, and
 * gen_internal.js looks for them only when the key is exactly true. OA-519 adds
 * the three cases Ely Co-op got wrong: a sliver between a re-entry and the next
 * exit merges its two pairs, an out-and-back to one point is kept when the
 * stretch it hides is long, and an event carries the label it is given.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { load, ENGINE_DIR } = require('./_engine.js');
const { findGapCuts, gapEvents, gapLabel, cutLabels, sheetEndNames, queueSheetEndNames } = load('frame_gaps.js');

// A 0..100 square frame and gen_internal's own two helpers, restated.
const inFrame = (p) => p[0] >= 0 && p[0] <= 100 && p[1] >= 0 && p[1] <= 100;
const frameCut = (p, q) => { let t = 1;
  if (q[0] < 0 && q[0] !== p[0]) t = Math.min(t, (0 - p[0]) / (q[0] - p[0]));
  if (q[0] > 100 && q[0] !== p[0]) t = Math.min(t, (100 - p[0]) / (q[0] - p[0]));
  if (q[1] < 0 && q[1] !== p[1]) t = Math.min(t, (0 - p[1]) / (q[1] - p[1]));
  if (q[1] > 100 && q[1] !== p[1]) t = Math.min(t, (100 - p[1]) / (q[1] - p[1]));
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; };
const unit = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };

// In at the left, down through the bottom edge at x=20, back in at x=60, on to the right.
const dip = [[10, 50], [20, 90], [20, 110], [60, 110], [60, 90], [90, 50]];

test('a stretch that leaves the frame between in-frame stops gives an exit and a re-entry, each pointing out', () => {
  const cuts = findGapCuts(dip, 0, dip.length - 1, inFrame, frameCut, unit);
  assert.strictEqual(cuts.length, 2);
  assert.deepStrictEqual(cuts[0].p, [20, 100]);
  assert.deepStrictEqual(cuts[1].p, [60, 100]);
  assert.deepStrictEqual(cuts[0].d, [0, 1]);   // both point down, off the sheet
  assert.deepStrictEqual(cuts[1].d, [0, 1]);
});

test('nothing outside the drawn span [s0, e] is looked at', () => {
  assert.deepStrictEqual(findGapCuts(dip, 3, 5, inFrame, frameCut, unit).length, 1);
  assert.deepStrictEqual(findGapCuts([[10, 10], [20, 20], [30, 30]], 0, 2, inFrame, frameCut, unit), []);
});

test('breaks become gap events in pairs, and a pair closer than the cluster distance is dropped', () => {
  const cuts = findGapCuts(dip, 0, dip.length - 1, inFrame, frameCut, unit);
  const ev = gapEvents('9', cuts, 7);
  assert.strictEqual(ev.length, 2);
  assert.deepStrictEqual(ev.map(e => [e.r, e.label, e.gap]), [['9', null, true], ['9', null, true]]);
  assert.deepStrictEqual(gapEvents('9', cuts, 41), []);   // 40 mm apart: under a 41 mm threshold
  const touch = findGapCuts([[10, 50], [20, 99], [21, 100.01], [22, 99], [90, 50]], 0, 4, inFrame, frameCut, unit);
  assert.strictEqual(touch.length, 2);
  assert.deepStrictEqual(gapEvents('9', touch, 7), []);   // a vertex a hair past the edge is not a journey
});

test('gen_internal.js looks for breaks only when design.gapExits is exactly true, and adds none twice', () => {
  const src = fs.readFileSync(path.join(ENGINE_DIR, 'gen_internal.js'), 'utf8');
  assert.match(src, /require\(_dep\('frame_gaps\.js'\)\)/);
  assert.match(src, /const gapCuts=DESIGN\.gapExits===true \? findGapCuts\(sh,s0,e,inFrame,frameCut,unit\) : \[\];/);
  assert.match(src, /events\.push\(\.\.\.gapEvents\(r,tr\.gapCuts,CLD,\{label:gapLabel\(lt,tr,TL\[r\]\),stops:tr\.stopParams\}\)\)/);
  assert.match(src, /if\(cl && e\.gap && cl\.some\(m=>m\.r===e\.r\)\) continue;/);
});

// OA-519. Down through the bottom edge at x=20, back in at x=60, a 1 mm sliver
// inside at x=61, out again, back in at x=90: Ely's 10 on its top edge.
const sliver = [[10, 50], [20, 90], [20, 110], [60, 110], [60, 99.5], [61, 99.5], [61, 110], [90, 110], [90, 90], [95, 50]];

test('OA-519 case 1: a re-entry and the next exit within the cluster distance, no stop between, are one excursion', () => {
  const cuts = findGapCuts(sliver, 0, sliver.length - 1, inFrame, frameCut, unit);
  assert.strictEqual(cuts.length, 4);
  const ev = gapEvents('10', cuts, 7);
  assert.deepStrictEqual(ev.map(e => e.cut.p), [[20, 100], [90, 100]]);   // no device on the sliver
});

test('OA-519 case 1: a stop on the sliver keeps it a place the route calls, so the pairs stay apart', () => {
  const cuts = findGapCuts(sliver, 0, sliver.length - 1, inFrame, frameCut, unit);
  const ev = gapEvents('10', cuts, 7, { stops: [0.5, 4.5, 8.5] });   // 4.5: on the sliver
  assert.deepStrictEqual(ev.map(e => e.cut.p), [[20, 100], [60, 100], [61, 100], [90, 100]]);
});

test('OA-519 case 2: out and back through one point is kept when the stretch off the sheet is long, and a hair is not', () => {
  const excursion = [[10, 50], [20, 90], [20, 150], [21, 150], [21, 90], [95, 50]];   // 100 mm off, back 1 mm along
  const cuts = findGapCuts(excursion, 0, excursion.length - 1, inFrame, frameCut, unit);
  assert.strictEqual(cuts.length, 2);
  assert.strictEqual(gapEvents('ZIP', cuts, 7).length, 2);
  const touch = findGapCuts([[10, 50], [20, 99], [21, 100.01], [22, 99], [90, 50]], 0, 4, inFrame, frameCut, unit);
  assert.deepStrictEqual(gapEvents('ZIP', touch, 7), []);
});

test('OA-519 case 3: a gap event carries the label it is given', () => {
  const cuts = findGapCuts(dip, 0, dip.length - 1, inFrame, frameCut, unit);
  assert.deepStrictEqual(gapEvents('10', cuts, 7, { label: 'Little Downham' }).map(e => e.label), ['Little Downham', 'Little Downham']);
});

test('OA-519 case 3: the label is the route\'s own "to X" only where no terminus cut carries it', () => {
  const none = {}, cut = { endCut: { p: [0, 0] } };
  assert.strictEqual(gapLabel({ start: 'Little Downham', end: false }, none, null), 'Little Downham');   // Ely's 10
  assert.strictEqual(gapLabel({ start: 'Cambridge', end: 'Littleport' }, cut, null), null);            // Ely's 9: its cuts say it
  assert.strictEqual(gapLabel({ start: false, end: false }, none, 'Ely'), 'Ely');                      // terminiLabels behind it
  assert.strictEqual(gapLabel({ start: false, end: false, gap: false }, none, 'Ely'), null);
  assert.strictEqual(gapLabel({ gap: 'Witchford' }, cut, null), 'Witchford');
});

// ---- cutLabels: which "to X" each terminus cut carries (buses-data Phase 1 re-run,
// Development Docs/phase1-zero-touch-rerun_2026-11-28.md). The cut shapes below are
// the ones DBG_TRIM printed for each place's real S4 build.
const S = { startCut: { p: [0, 0] } }, E = { endCut: { p: [0, 0] } }, BOTH = { ...S, ...E };

test('terminiLiteral: a route cut only at its start carries its START label, not its end\'s (Chard 95)', () => {
  const lt = { start: 'Taunton', end: 'Merriott' };
  assert.deepStrictEqual(cutLabels(lt, S, null, true), { start: 'Taunton', end: null });
  // the historic rule, kept for hand configs, is the fault the drafts printed
  assert.deepStrictEqual(cutLabels(lt, S, null, false), { start: 'Merriott', end: null });
  for (const [s, e] of [['Exeter', 'Newton Abbot'], ['Bristol', 'Wrington'], ['Blyth', 'Ashington'],
    ['Widdrington Station', 'Bedlington Station'], ['Guide Post', 'Bedlington Station']])
    assert.strictEqual(cutLabels({ start: s, end: e }, S, null, true).start, s);   // Chudleigh Knighton 39, Yatton X10, Bedlington 1/434/448
});

test('terminiLiteral: a label never moves to the other tail\'s cut (Folkestone 71)', () => {
  // the 71's end, Cheriton, is drawn on the sheet; its cut is the other end
  assert.deepStrictEqual(cutLabels({ end: 'Cheriton' }, S, null, true), { start: null, end: null });
  assert.deepStrictEqual(cutLabels({ end: 'Cheriton' }, S, null, false), { start: 'Cheriton', end: null });
});

test('both tails cut: each side takes its own label in either mode (Kingsbury 767)', () => {
  const lt = { start: 'Dordon', end: 'Atherstone' };
  for (const lit of [true, false]) assert.deepStrictEqual(cutLabels(lt, BOTH, null, lit), { start: 'Dordon', end: 'Atherstone' });
});

test('without terminiLiteral the one configured label still follows the cut that exists (66/C2/193, 2026-07-20)', () => {
  assert.deepStrictEqual(cutLabels({ end: 'Somersham' }, S, null, false), { start: 'Somersham', end: null });
  assert.deepStrictEqual(cutLabels({ start: 'Ramsey' }, E, null, false), { start: null, end: 'Ramsey' });
  assert.deepStrictEqual(cutLabels({}, E, 'Ely', false), { start: null, end: 'Ely' });
  assert.deepStrictEqual(cutLabels({ end: false, start: 'Ramsey' }, E, null, false), { start: null, end: null });
});

test('terminiLiteral: false suppresses, and terminiLabels stands in only when neither side is set', () => {
  assert.deepStrictEqual(cutLabels({ start: false, end: 'Ely' }, BOTH, null, true), { start: null, end: 'Ely' });
  assert.deepStrictEqual(cutLabels({}, BOTH, 'Ely', true), { start: 'Ely', end: 'Ely' });
  assert.deepStrictEqual(cutLabels({ end: 'March' }, BOTH, 'Ely', true), { start: null, end: 'March' });
});

test('gen_internal.js takes its cut labels from cutLabels, with terminiLiteral read as exactly true', () => {
  const src = fs.readFileSync(path.join(ENGINE_DIR, 'gen_internal.js'), 'utf8');
  assert.match(src, /cutLabels\(lt,tr,TL\[r\],IR\.terminiLiteral===true\)/);
  assert.doesNotMatch(src, /const only = \(eDef/, 'the private copy of the single-tail rule is gone');
});

// ---- sheetEndNames: the name an end that finishes ON the sheet prints beside its
// terminus badge (buses-data Phase 1b, Yatton after claude-skills #412: the B1 ended
// at Worle and the X10 at Wrington with a badge, no name, and 0 build warnings).
const NONE = { startCut: null, endCut: null };

test('sheetEndNames: a tail that ends on the sheet names itself, and a cut tail leaves its name to cutLabels (Yatton B1, X10)', () => {
  assert.deepStrictEqual(sheetEndNames({ start: 'Worle', end: 'Bristol' }, E, true), { start: 'Worle', end: null });
  assert.deepStrictEqual(sheetEndNames({ start: 'Bristol', end: 'Wrington' }, S, true), { start: null, end: 'Wrington' });
  assert.deepStrictEqual(sheetEndNames({ start: 'A', end: 'B' }, NONE, true), { start: 'A', end: 'B' });
  assert.deepStrictEqual(sheetEndNames({ start: 'A', end: 'B' }, BOTH, true), { start: null, end: null });
});

test('without the key no on-sheet end is named, so a hand-built sheet is byte-identical', () => {
  for (const tr of [NONE, S, E, BOTH]) assert.deepStrictEqual(sheetEndNames({ start: 'A', end: 'B' }, tr, false), { start: null, end: null });
});

test('sheetEndNames: false, blank and absent sides print nothing', () => {
  assert.deepStrictEqual(sheetEndNames({ start: false, end: '  ' }, NONE, true), { start: null, end: null });
  assert.deepStrictEqual(sheetEndNames({}, NONE, true), { start: null, end: null });
});

test('gen_internal.js names on-sheet ends through sheetEndNames, gated on internalRoads.sheetEndNames and NOT terminiLiteral, and queues them after the badge', () => {
  const src = fs.readFileSync(path.join(ENGINE_DIR, 'gen_internal.js'), 'utf8');
  assert.match(src, /sheetEndNames\(\(\(IR\.termini\|\|\{\}\)\[r\]\)\|\|\{\},tr,IR\.sheetEndNames===true\)/);
  assert.doesNotMatch(src, /sheetEndNames\([^)]*terminiLiteral/, 'the names must not ride on terminiLiteral (High Wycombe Aldi)');
  assert.match(src, /'the '\+list\.join\('\/'\)\+' terminus badge'\);\n\s*queueSheetEndNames\(ms, bpx, bpy, bs,/);
});

// queueSheetEndNames: what a named terminus cluster hands the labeller.
const fakeLab = () => { const items = []; return { items, add: (it) => items.push(it) }; };
const CTX = (LAB) => ({ C: { B1: '#4477AA', X10: '#EE6677' }, LAB, inkOnWhite: (c) => c, placeLabel: () => { throw new Error('LAB is present'); } });
const BS = { xw: 0, h: 2.6 };

test('queueSheetEndNames: a named end becomes one mustPlace label in its own ink, exempt from its own badge', () => {
  const LAB = fakeLab();
  queueSheetEndNames([{ r: 'B1', name: 'Worle' }], 18.3, 164.5, BS, CTX(LAB));
  assert.strictEqual(LAB.items.length, 1);
  const it = LAB.items[0];
  assert.deepStrictEqual([it.text, it.fill, it.mustPlace, it.priority, it.wrap], ['Worle', '#4477AA', true, 20, false]);
  assert.deepStrictEqual(it.at, [18.3, 164.5]);
  assert.ok(it.own[0] < 18.3 && it.own[2] > 18.3 && it.own[1] < 164.5 && it.own[3] > 164.5, 'own box covers the badge');
});

test('queueSheetEndNames: a name two routes share prints once in black; distinct names each print', () => {
  let LAB = fakeLab();
  queueSheetEndNames([{ r: 'B1', name: 'Worle' }, { r: 'X10', name: 'Worle' }], 0, 0, BS, CTX(LAB));
  assert.deepStrictEqual(LAB.items.map((i) => [i.text, i.fill]), [['Worle', '#111']]);
  LAB = fakeLab();
  queueSheetEndNames([{ r: 'B1', name: 'Worle' }, { r: 'X10', name: 'Wrington' }], 0, 0, BS, CTX(LAB));
  assert.deepStrictEqual(LAB.items.map((i) => i.text), ['Worle', 'Wrington']);
});

test('queueSheetEndNames: an unnamed cluster queues nothing, which is every hand-built sheet', () => {
  const LAB = fakeLab();
  queueSheetEndNames([{ r: 'B1' }, { r: 'X10' }], 0, 0, BS, CTX(LAB));
  assert.strictEqual(LAB.items.length, 0);
});
