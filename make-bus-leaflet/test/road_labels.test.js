/*
 * road_labels — internalRoads road names, and internalRoads.roadLabelPin (buses-data OA-176).
 *
 * OPT-IN, absent => byte-identical, so the byte gates run only the OFF path: no
 * committed map sets roadLabelPin. What is held here is the rule. A name is
 * gathered from the drawn skeleton, or from roads_geo when no bus uses it, and a
 * pinned name counts as one the town asked for. Placement RESERVES its box and
 * hands back the <text> rather than writing it, so the caller keeps the paint
 * order. And the reason the key exists: a box reserved first wins, so a name
 * placed before the badge pass keeps a spot the badge would otherwise take, which
 * is Ramsey's Great Whyte under laneTrim.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { load, ENGINE_DIR } = require('./_engine.js');
const { roadLabels } = load('road_labels.js');
const FONT = load('font_metrics.js');

// A 0..200 square frame, no coreBox, and a box register shaped like label_placer's.
function world(IR, SKEL, ways = [], extra = {}) {
  const boxes = [];
  const hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const overlaps = (b) => boxes.some((r) => hit(b, r));
  const deps = {
    IR, SKEL, RG: { ways }, XY: (ll) => ll, FONT, iconBoxes: new Set(),
    overlaps, overlapsNoIcons: overlaps,
    inFrame: (p) => p[0] >= 0 && p[0] <= 200 && p[1] >= 0 && p[1] <= 200,
    inCore: () => false,
    reserve: (...b) => boxes.push(b),
    esc: (s) => s,
    ...extra,
  };
  return { boxes, overlaps, ...roadLabels(deps) };
}

// One straight road, Great Whyte, a single segment: its centroid is its only spot.
const SKEL = [{ name: 'Great Whyte', p: [100, 100], q: [140, 100] }, { name: null, p: [0, 0], q: [10, 0] }];

test('roadNameAgg gathers by name, pulls a pinned name from roads_geo, and drops an excluded one', () => {
  const ways = [{ tags: { name: 'Oilmills Road' }, geometry: [[20, 20], [60, 20]] },
                { tags: { name: 'High Street' }, geometry: [[30, 30], [50, 30]] }];
  const IR = { roadLabelPin: ['Oilmills Road'], roadLabelInclude: ['High Street'], roadLabelExclude: ['High Street'],
               roadRename: [['Great Whyte', 'Great Whyte (B1040)']] };
  const { roadNameAgg } = world(IR, SKEL, ways);
  const { agg, incl, ren } = roadNameAgg();
  assert.deepStrictEqual(Object.keys(agg).sort(), ['Great Whyte', 'Oilmills Road']);
  assert.strictEqual(agg['Oilmills Road'].len, 40);
  assert.ok(incl.includes('Oilmills Road'), 'a pinned name is one the town asked for');
  assert.strictEqual(ren('Great Whyte'), 'Great Whyte (B1040)');
});

test('without a pin the key changes nothing in the asked-for list', () => {
  const { roadNameAgg } = world({ roadLabelInclude: ['Great Whyte'] }, SKEL);
  assert.deepStrictEqual(roadNameAgg().incl, ['Great Whyte']);
});

test('placeRoadName reserves its box and returns the text without writing it', () => {
  const { roadNameAgg, placeRoadName, boxes } = world({}, SKEL);
  const { agg, ren } = roadNameAgg();
  const r = placeRoadName('Great Whyte', agg['Great Whyte'], ren);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(boxes.length, 1);
  assert.match(r.svg, /^<text x="120\.00" y="100\.00"[^>]*>Great Whyte<\/text>$/);
});

test('the box reserved FIRST wins: a badge before the name drops it, the name before the badge keeps it', () => {
  const badge = [116, 98, 124, 102];   // a route badge on the road's only candidate spot
  {
    const w = world({}, SKEL); const { agg, ren } = w.roadNameAgg();
    w.boxes.push(badge);               // today's order: the badge pass runs first
    const r = w.placeRoadName('Great Whyte', agg['Great Whyte'], ren);
    assert.deepStrictEqual([r.ok, r.anyInFrame], [false, true], 'blocked, not off-frame');
  }
  {
    const w = world({ roadLabelPin: ['Great Whyte'] }, SKEL); const { agg, ren } = w.roadNameAgg();
    const r = w.placeRoadName('Great Whyte', agg['Great Whyte'], ren);   // pinned: before the badges
    assert.strictEqual(r.ok, true);
    assert.strictEqual(w.overlaps(badge), true, 'the badge pass now finds the spot taken and goes elsewhere');
  }
});

test('gen_internal pins before the badge pass, only when the key is set, and paints pinned names in the road-label block', () => {
  const src = fs.readFileSync(path.join(ENGINE_DIR, 'gen_internal.js'), 'utf8');
  const pin = src.indexOf("if(IR && SKEL && (IR.roadLabelPin||[]).length){");
  const badges = src.indexOf('// ---- internalRoads: terminus arrows at the frame cuts');
  const block = src.indexOf('// ---- road-name labels ----');
  assert.ok(pin > 0 && pin < badges && badges < block, `pin ${pin}, badges ${badges}, road-label block ${block}`);
  assert.match(src.slice(block), /let r=ROAD_PINNED\.get\(n\); const pinned=!!\(r&&r\.ok\);\s*if\(!pinned\) r=placeRoadName\(n,a,ren\);\s*if\(r\.ok\) out\(r\.svg\);/);
});

// design.roadNamesInFrame (engine 1.2, buses-data plan C16): New Alresford's "Bighton Road" ran
// along the top of the frame, its centre inside and its letters 1.7 mm above (T6 text-clipped).
const EDGE = [{ name: 'Bighton Road', p: [100, 0.5], q: [140, 0.5] }];

test('a road name whose centre is in the frame and whose letters are not: placed without the key', () => {
  const w = world({}, EDGE); const { agg, ren } = w.roadNameAgg();
  assert.strictEqual(w.placeRoadName('Bighton Road', agg['Bighton Road'], ren).ok, true);
});

test('with roadNamesInFrame the same name is refused, and reported in frame but blocked', () => {
  const w = world({}, EDGE, [], { nameBox: [0, 0, 200, 200] }); const { agg, ren } = w.roadNameAgg();
  const r = w.placeRoadName('Bighton Road', agg['Bighton Road'], ren);
  assert.deepStrictEqual([r.ok, r.anyInFrame], [false, true]);
  assert.strictEqual(w.boxes.length, 0, 'a refused name reserved its box');
});

// design.roadNameOneRun (buses-data 2026-12-13). A line that runs along four villages'
// High Streets on its way in gathers all four under one name, and their centroid is on
// no road: Chatteris's "High Street" sat beside a drain, 800 m from the street.
const VILLAGES = [
  { name: 'High Street', p: [100, 40], q: [100, 60] },      // the town's own, in the frame
  { name: 'High Street', p: [100, 60], q: [104, 75] },      // ...and its next segment
  { name: 'High Street', p: [-300, 250], q: [-290, 260] },  // a village off the frame
  { name: 'High Street', p: [-280, -150], q: [-260, -140] },// another
  { name: 'High Street', p: [400, 300], q: [420, 310] },    // and a third
];

test('without roadNameOneRun every segment of a name counts, so the centroid can sit on no road', () => {
  const { roadNameAgg } = world({}, VILLAGES);
  assert.strictEqual(roadNameAgg().agg['High Street'].segs.length, 5);
});

test('roadNameOneRun keeps only the run with most length in the frame', () => {
  const { roadNameAgg, placeRoadName } = world({}, VILLAGES, [], { oneRunPerName: true });
  const { agg, ren } = roadNameAgg();
  assert.deepStrictEqual(agg['High Street'].segs.map((s) => s[0]), [[100, 40], [100, 60]]);
  const r = placeRoadName('High Street', agg['High Street'], ren);
  assert.strictEqual(r.ok, true);
  const x = +r.svg.match(/x="([\d.]+)"/)[1], y = +r.svg.match(/y="([\d.]+)"/)[1];
  assert.ok(Math.abs(x - 101) < 3 && y > 40 && y < 75, `placed on the town's own High Street, got ${x},${y}`);
});

test('roadNameOneRun joins a run broken by a short unnamed edge, and splits at a longer gap', () => {
  const { oneRun, RUN_GAP } = load('road_labels.js');
  const inFrame = () => true;
  const gap = RUN_GAP - 1, far = RUN_GAP + 1;
  const near = oneRun([[[0, 0], [30, 0]], [[30 + gap, 0], [60 + gap, 0]]], inFrame);
  assert.strictEqual(near.length, 2, 'a gap under RUN_GAP is one run');
  const apart = oneRun([[[0, 0], [30, 0]], [[30 + far, 0], [40 + far, 0]]], inFrame);
  assert.deepStrictEqual(apart, [[[0, 0], [30, 0]]], 'a gap over RUN_GAP is two runs; the longer wins');
});

test('roadNameOneRun drops a name with no length in the frame', () => {
  const off = [{ name: 'High Street', p: [-300, 250], q: [-290, 260] }, { name: 'High Street', p: [400, 300], q: [420, 310] }];
  const { roadNameAgg } = world({}, off, [], { oneRunPerName: true });
  assert.strictEqual(roadNameAgg().agg['High Street'], undefined);
});
