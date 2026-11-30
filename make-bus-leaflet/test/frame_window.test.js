/*
 * frame_window.js — a drafted town's drawn window is its frame, not its ATCO block
 * (buses-data plan T6, 2026-11-30). S6 read routes_intown_atco.json as the drawn
 * window, which on a drafted town is the anchor's whole block, and went HARD on three
 * of the trial's sheets. The window is now derived with "in town" meaning within
 * coreRadiusKm of the anchor; a town with no coreRadiusKm reads the file as before.
 * The S6 end of it is tools/prove-s6-checks.js case 1c, which runs in buses-data.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./_engine');
const { frameWindow } = load('frame_window.js');

// Anchor A at the origin; every stop carries the town's prefix P, and the chain runs
// west to east: P far west (5 km), P edge (1.5 km), P core (0.3 km), A, P core east,
// P edge east (2.0 km), P far east (8 km). One degree of longitude here is ~111 km.
const at = (km) => [0, km / 111.32];
const LL = { PW5: at(-5), PW1: at(-1.5), PC1: at(-0.3), A: at(0), PC2: at(0.3), PE2: at(2.0), PE8: at(8) };
const SEQ = ['PW5', 'PW1', 'PC1', 'A', 'PC2', 'PE2', 'PE8'];
const FULL = { R: { directions: [{ name: 'W to E', stops: SEQ }], canonical: [{ name: 'W to E', stops: SEQ }], all: SEQ } };
const CFG = { prefix: 'P', buf: 1, anchor: 'A', maxEdgeKm: 2.5, coreRadiusKm: 1.2 };

test('a town with no coreRadiusKm has no frame, so S6 reads the file as before', () => {
  const { coreRadiusKm, ...handBuilt } = CFG;
  assert.equal(coreRadiusKm, 1.2);
  assert.equal(frameWindow({ intownCfg: handBuilt, full: FULL, ll: LL }), null);
  assert.equal(frameWindow({ intownCfg: { ...CFG, anchor: 'NOWHERE' }, full: FULL, ll: LL }), null,
    'an anchor with no coordinate has no frame either');
});

test('the window is the stops within the radius plus one each side, not the whole block', () => {
  const f = frameWindow({ intownCfg: CFG, full: FULL, ll: LL });
  assert.deepEqual(f.window.R, ['PW1', 'PC1', 'A', 'PC2', 'PE2'],
    'the block stops 5 and 8 km out are drawn nowhere and are not in the window');
  assert.equal(f.coreRadiusKm, 1.2);
  assert.equal(f.anchor, 'A');
});

test('in town is a distance, whatever the code', () => {
  const f = frameWindow({ intownCfg: CFG, full: FULL, ll: LL });
  assert.equal(f.isCore('PC1'), true);
  assert.equal(f.isCore('PE2'), false, 'a stop of the town\'s own block 2 km out is past the frame');
  assert.equal(f.isCore('PE8'), false);
});

test('the edge keeps derive_intown\'s maxEdgeKm cap', () => {
  const f = frameWindow({ intownCfg: { ...CFG, maxEdgeKm: 1.8 }, full: FULL, ll: LL });
  assert.deepEqual(f.window.R, ['PW1', 'PC1', 'A', 'PC2'], 'the east edge stop at 2.0 km is beyond a 1.8 km cap');
});
