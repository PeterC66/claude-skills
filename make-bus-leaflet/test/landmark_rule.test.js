// landmark_rule.js — the drafter's landmark rule (buses-data plan, part 4 and T5).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildDay, landmarkRule, landmarkBudget, landmarkReport, band, closedInOsm, sizeScore, secondary, WALK_M } = require('./_engine.js').load('landmark_rule.js');

const stop = [52.0, 0.0];
const north = (m) => [52.0 + m / 111320, 0.0];          // a point m metres north of the stop
const el = (id, tags, extra = {}) => ({ type: 'node', id, tags, ...extra });

test('a place past the walking limit is left off, and says how far', () => {
  const pois = [{ cat: 'library', name: 'Near', ll: north(100), osm: 'node/1' }, { cat: 'library', name: 'Far', ll: north(WALK_M + 50), osm: 'node/2' }];
  const r = landmarkRule({ pois, elements: [el(1, {}), el(2, {})], stopLL: [stop], today: '2026-11-30' });
  assert.deepStrictEqual(r.kept.map(p => p.name), ['Near']);
  assert.strictEqual(r.leftOff[0].reason, 'far');
  assert.ok(r.leftOff[0].m > WALK_M);
});

test('a place OpenStreetMap marks closed is left off', () => {
  assert.strictEqual(closedInOsm({ 'disused:amenity': 'library' }, '2026-11-30'), true);
  assert.strictEqual(closedInOsm({ end_date: '2025-06' }, '2026-11-30'), true);
  assert.strictEqual(closedInOsm({ end_date: '2027' }, '2026-11-30'), false);
  assert.strictEqual(closedInOsm({ amenity: 'library' }, '2026-11-30'), false);
  assert.strictEqual(closedInOsm({ amenity: 'library', 'disused:amenity': 'library' }, '2026-11-30'), true);
});

test('an open place is not closed by what the building used to be (R1 N47)', () => {
  // Huntingdon's Food Warehouse, way/150714987, and the Old Queen Elizabeth School, as OpenStreetMap has them
  assert.strictEqual(closedInOsm({ shop: 'supermarket', 'disused:shop': 'carpet' }, '2026-12-22'), false);
  assert.strictEqual(closedInOsm({ amenity: 'community_centre', 'disused:school': 'yes' }, '2026-12-22'), false);
});

test('a year or a month closes a place when it is over, not on its first day (R1 N48)', () => {
  assert.strictEqual(closedInOsm({ shop: 'supermarket', end_date: '2027' }, '2027-06-01'), false);
  assert.strictEqual(closedInOsm({ shop: 'supermarket', end_date: '2027' }, '2028-01-01'), true);
  assert.strictEqual(closedInOsm({ shop: 'supermarket', end_date: '2027-03' }, '2027-03-31'), false);
  assert.strictEqual(closedInOsm({ shop: 'supermarket', end_date: '2027-03-31' }, '2027-03-31'), true);
});

test("the day is the one the sheet prints, and the clock's only where it prints none (R1 N48)", () => {
  const now = new Date('2031-05-05T12:00:00Z');
  assert.strictEqual(buildDay('21 December 2026', now), '2026-12-21');
  assert.strictEqual(buildDay('1 June 2026', now), '2026-06-01');
  assert.strictEqual(buildDay(undefined, now), '2031-05-05');
});

test('the score orders by category band, then Wikidata, size and closeness; ties by OpenStreetMap id', () => {
  const pois = [
    { cat: 'pub', name: 'Pub', ll: north(10), osm: 'node/9' },
    { cat: 'library', name: 'Library', ll: north(100), osm: 'node/5' },
    { cat: 'gp', name: 'GP linked', ll: north(200), osm: 'node/7' },
    { cat: 'gp', name: 'GP', ll: north(200), osm: 'node/6' },
    { cat: 'gp', name: 'GP twin', ll: north(200), osm: 'node/4' },
  ];
  const els = [el(9, {}), el(5, {}), el(7, { wikidata: 'Q1' }), el(6, {}), el(4, {})];
  const r = landmarkRule({ pois, elements: els, stopLL: [stop], today: '2026-11-30' });
  assert.deepStrictEqual(r.kept.map(p => p.name), ['Library', 'GP linked', 'GP twin', 'GP', 'Pub']);
});

test('bands: a secondary school and a sports centre are high, a primary and a gym are not', () => {
  assert.strictEqual(band({ cat: 'school', name: 'Beaconsfield High' }, {}), 'high');
  assert.strictEqual(band({ cat: 'school', name: 'Ramsey Junior' }, {}), 'middle');
  assert.strictEqual(band({ cat: 'school', name: 'X' }, { 'isced:level': '2;3' }), 'high');
  assert.strictEqual(secondary({ name: 'Hill Primary Academy' }), false);
  assert.strictEqual(band({ cat: 'leisure', name: 'Gym' }, { leisure: 'fitness_centre' }), 'low');
  assert.strictEqual(band({ cat: 'leisure', name: 'Centre' }, { leisure: 'sports_centre' }), 'high');
  assert.strictEqual(band({ cat: 'park', name: 'Park' }, {}), 'low');
});

test('a railway station outranks anything else, even the biggest linked shop at the stop (plan C16 item 9)', () => {
  assert.strictEqual(band({ cat: 'station', name: 'Huntingdon' }, {}), 'top');
  const huge = { minlat: 52.0, maxlat: 52.1, minlon: 0.0, maxlon: 0.15 };   // far past 10 km²
  const pois = [
    { cat: 'shop', name: 'Superstore', ll: north(0), osm: 'node/1' },
    { cat: 'station', name: 'Station', ll: north(WALK_M - 1), osm: 'node/2' },
  ];
  const r = landmarkRule({ pois, elements: [el(1, { wikidata: 'Q1' }, { bounds: huge }), el(2, {})], stopLL: [stop], today: '2026-12-03' });
  assert.deepStrictEqual(r.kept.map(p => p.name), ['Station', 'Superstore']);
  // and it is still subject to the walk limit, like every place
  const far = landmarkRule({ pois: [{ cat: 'station', name: 'Far', ll: north(WALK_M + 50), osm: 'node/3' }], elements: [el(3, {})], stopLL: [stop], today: '2026-12-03' });
  assert.strictEqual(far.leftOff[0].reason, 'far');
});

test('size counts only past 1,000 square metres and never above its weight', () => {
  assert.strictEqual(sizeScore(0), 0);
  assert.strictEqual(sizeScore(1000), 0);
  assert.ok(sizeScore(100000) > 4 && sizeScore(100000) < 6);
  assert.strictEqual(sizeScore(1e12), 10);
});

test('the budget counts PLACED symbols: two a cell, the cap sheet-wide, and a refusal is recorded', () => {
  const b = landmarkBudget({ frame: { x0: 0, y0: 0, x1: 100, y1: 100 }, cfg: { sheetCap: 3 } });
  const p = (n) => ({ name: n });
  const a1 = p('a1'), a2 = p('a2'), a3 = p('a3'), c1 = p('c1'), d1 = p('d1');
  assert.ok(b.admit(a1, 1, 1)); b.take(a1, 1, 1);
  assert.ok(b.admit(a2, 2, 2));                 // admitted, then no clear spot: no slot spent
  assert.ok(b.admit(a3, 3, 3)); b.take(a3, 3, 3);
  assert.ok(!b.admit(a2, 2, 2));                // a third in the same 15 mm cell
  assert.strictEqual(b.refused.get(a2), 'budget');
  assert.ok(b.admit(c1, 50, 50)); b.take(c1, 50, 50);
  assert.ok(!b.admit(d1, 80, 80));              // the sheet's cap of three
  assert.strictEqual(b.refused.get(d1), 'cap');
  const rep = landmarkReport({ leftOff: [] }, b, [a1], []);
  assert.deepStrictEqual(rep.leftOff.map(x => x.reason).sort(), ['other places nearby scored higher', 'other places on the sheet scored higher']);
});
