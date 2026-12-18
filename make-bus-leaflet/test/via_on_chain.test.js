'use strict';
// via_on_chain.js — every "via" place and spoke stop lies on the route's own chain (buses-data OA-631).
const test = require('node:test');
const assert = require('node:assert');

const { viaOnChain, viaPlaces, samePlace, GATES } = require('./_engine.js').load('via_on_chain.js');

// A register in memory: ATCO -> [LocalityName, Parent], and the set of names it knows.
// Huntingdon's route 9 as it really is, and the Hartford the v6.0 sheet sent it through.
const STOPS = {
  H1: ['Huntingdon'], G1: ['Godmanchester'], HA: ['Hemingford Abbots'], HG: ['Hemingford Grey'], S1: ['St Ives'],
  HX: ['Hartford', 'Huntingdon'],   // a Hartford stop filed under Huntingdon's token: NOT on route 9
};
const KNOWN = ['Huntingdon', 'Godmanchester', 'Hemingford Abbots', 'Hemingford Grey', 'St Ives', 'Hartford'];
const register = {
  localitiesOf: (a) => STOPS[a] || [],
  isLocality: (n) => KNOWN.some(k => k.toLowerCase() === String(n).toLowerCase()),
};
const norm = (r) => String(r).toUpperCase();
const chain = { '9': ['H1', 'G1', 'HA', 'HG', 'S1'], '303': ['H1'] };   // 303 has a chain but is not displayed
const run = (routes, reg = register) => viaOnChain({ routes, displayed: new Set(['9']), norm, chainOf: r => chain[r] || null, register: reg });

const V60 = {   // Huntingdon S3 2026-10-11_0703, route 9 only
  internalDesc: { '9': ['Huntingdon – St Ives', 'Mon & Fri · via Hartford & Wyton · morning & evening only'] },
  external: [{ route: '9', label: 'St Ives', stops: ['Hartford', 'Wyton', 'St Ives'] }],
};
const V61 = {
  internalDesc: { '9': ['Huntingdon – St Ives', 'Mon & Fri · via Godmanchester & the Hemingfords'] },
  external: [{ route: '9', label: 'St Ives', stops: ['Godmanchester', 'Hemingford Grey', 'St Ives'] }],
};

test('v6.0: Hartford is off route 9\'s chain, in the panel AND on the spoke', () => {
  const r = run(V60);
  assert.deepStrictEqual(r.offChain.map(o => `${o.where} ${o.name}`).sort(), ['external[0].stops Hartford', 'internalDesc["9"] Hartford']);
});

test('Wyton is not a register locality, so it is unverifiable rather than HARD', () => {
  const r = run(V60);
  assert.ok(r.unverifiable.some(u => u.name === 'Wyton' && /not a NaPTAN locality/.test(u.why)));
  assert.ok(!r.offChain.some(o => o.name === 'Wyton'));
});

test('v6.1: the corrected sheet is quiet, the Hemingfords plural included', () => {
  const r = run(V61);
  assert.deepStrictEqual(r.offChain, []);
  assert.deepStrictEqual(r.unverifiable, []);
  assert.ok(r.checked >= 4);
});

test('the spoke\'s own destination is the terminus check\'s, not this one\'s', () => {
  const r = run({ external: [{ route: '9', label: 'Hartford', stops: ['Godmanchester', 'Hartford'] }] });
  assert.deepStrictEqual(r.offChain, []);
});

test('a route not on the sheet is not asked about', () => {
  const r = run({ internalDesc: { '303': ['x', 'via Hartford'] } });
  assert.deepStrictEqual(r.offChain, []);
  assert.strictEqual(r.checked, 0);
});

test('with no register nothing is called off-chain, and it says it did not run', () => {
  const r = run(V60, null);
  assert.deepStrictEqual(r.offChain, []);
  assert.match(r.notRun, /no NaPTAN register/);
});

test('a gate: an off-chain place is HARD (buses-data OA-636)', () => {
  assert.strictEqual(GATES, true);
  assert.strictEqual(run(V60).severity, 'hard');
});

test('viaPlaces reads the panel\'s own grammar', () => {
  assert.deepStrictEqual(viaPlaces('Mon & Fri · via Hartford & Wyton · morning & evening only'), ['Hartford', 'Wyton']);
  assert.deepStrictEqual(viaPlaces('daily · via Fenstanton (busway)'), ['Fenstanton']);
  assert.deepStrictEqual(viaPlaces('Mon–Sat (some via Gransden)'), []);
  assert.deepStrictEqual(viaPlaces('circular via RAF Alconbury & the Alconburys'), ['RAF Alconbury', 'Alconburys']);
  assert.deepStrictEqual(viaPlaces('Huntingdon – St Ives'), []);
});

// Ashorne on the unattended trial (18 December 2026): NaPTAN files the stops of its 15, 69
// and 77 under "Chesterton and Kingston", and the drafter printed that name. The check split
// it on "and", and Kingston (a locality elsewhere, on none of these stops) went HARD.
const ASH_STOPS = { CK: ['Chesterton and Kingston'], LI: ['Lighthorne'], LH: ['Lighthorne Heath'], GA: ['Gaydon'], WA: ['Warwick'] };
const ASH_KNOWN = ['Chesterton and Kingston', 'Lighthorne', 'Lighthorne Heath', 'Gaydon', 'Warwick', 'Kingston', 'Chesterton', 'Hartford'];
const ashReg = {
  localitiesOf: (a) => ASH_STOPS[a] || [],
  isLocality: (n) => ASH_KNOWN.some(k => k.toLowerCase() === String(n).toLowerCase()),
};
const ashChain = { '15': ['WA', 'CK', 'LI', 'GA'], '69': ['CK', 'LI'], '77': ['CK', 'LH'] };
const ash = (internalDesc) => viaOnChain({ routes: { internalDesc }, displayed: new Set(['15', '69', '77']), norm,
  chainOf: r => ashChain[r] || null, register: ashReg });

test('Ashorne: a locality whose own name holds "and" is one place, not two', () => {
  const r = ash({ // S3 2026-12-18, as drafted
    '15': ['Gaydon – Ashorne – Warwick', 'Mon-Sat · via Chesterton and Kingston & Lighthorne'],
    '69': ['Leamington Spa – Ashorne – Lighthorne', 'Mon-Sat · via Chesterton and Kingston · daytime only'],
    '77': ['Leamington Spa – Ashorne – Stratford-upon-Avon', 'Daily · via Chesterton and Kingston & Lighthorne Heath'],
  });
  assert.deepStrictEqual(r.offChain, []);
  assert.deepStrictEqual(r.unverifiable, []);
  assert.strictEqual(r.checked, 5);
});

test('Ashorne: the name is kept whole however the sheet spells its join', () => {
  assert.deepStrictEqual(ash({ '15': ['x', 'via Chesterton & Kingston, Lighthorne'] }).offChain, []);
  assert.deepStrictEqual(ash({ '15': ['x', 'via chesterton AND kingston'] }).offChain, []);
});

test('a name is kept whole only where the route calls: off the chain it is still read as a list', () => {
  // the 69's chain has no Gaydon and no Warwick, so "Gaydon and Warwick" is two places and both go HARD
  const r = ash({ '69': ['x', 'via Gaydon and Warwick'] });
  assert.deepStrictEqual(r.offChain.map(o => o.name), ['Gaydon', 'Warwick']);
  // and a joint name on ANOTHER drawn route's chain (the 69's) does not shelter this one's half of it
  const s = viaOnChain({ routes: { internalDesc: { '9': ['x', 'via Chesterton and Kingston'] } }, displayed: new Set(['9', '69']), norm,
    chainOf: r => ({ '9': ['GA'], '69': ['CK', 'LI'] })[r] || null, register: ashReg });
  assert.deepStrictEqual(s.offChain.map(o => o.name).sort(), ['Chesterton', 'Kingston']);
});

test('the list Huntingdon\'s v6.0 printed is still two places, and Hartford still HARD', () => {
  const r = run(V60);
  assert.ok(r.offChain.some(o => o.where === 'internalDesc["9"]' && o.name === 'Hartford'));
  assert.ok(r.unverifiable.some(u => u.name === 'Wyton'));
});

test('viaPlaces keeps a named whole and splits the rest', () => {
  assert.deepStrictEqual(viaPlaces('Mon-Sat · via Chesterton and Kingston & Lighthorne', ['Chesterton and Kingston', 'Lighthorne']),
    ['Chesterton and Kingston', 'Lighthorne']);
  assert.deepStrictEqual(viaPlaces('via Highbury & Islington and Holloway', ['Highbury & Islington']), ['Highbury & Islington', 'Holloway']);
  assert.deepStrictEqual(viaPlaces('via Chesterton and Kingston & Lighthorne'), ['Chesterton', 'Kingston', 'Lighthorne']);
  // a whole word only: "Kingston" is not taken out of "Kingstone"
  assert.deepStrictEqual(viaPlaces('via Chesterton and Kingstone', ['Chesterton and Kingston']), ['Chesterton', 'Kingstone']);
});

test('samePlace is loose in the safe direction only', () => {
  assert.ok(samePlace('Hemingfords', 'Hemingford Grey'));
  assert.ok(samePlace('Saint Ives', 'St Ives'));
  assert.ok(samePlace('Alconbury', 'Alconbury Weston'));
  assert.ok(!samePlace('Hartford', 'Huntingdon'));
  assert.ok(!samePlace('Wyton', 'Wistow'));
});
