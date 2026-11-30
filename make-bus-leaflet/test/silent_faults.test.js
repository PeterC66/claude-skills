'use strict';
/*
 * silent_faults.js — each of the six checks against a synthetic build, drawn in the
 * marks the generators draw (gen_internal.js's anchor square and frame clip,
 * gen_external_radial.js's spokes, boxes and panel), with a five-stop NaPTAN register.
 * One clean build passes every check; one change per check makes exactly that check
 * fail. The same checks were proved red on the trial's real sheets by
 * tools/prove-red-silent-faults.js, which needs the trial folder and so cannot run here.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ENGINE_DIR, load } = require('./_engine');
const { checkBuild, destinationsOf, normPlace } = load('silent_faults.js');

// A town at 52,0. R1 runs Westville - the anchor - Eastham; R2 runs on to Farville, 11 km east.
const LL = {
  W2: [52, -0.06], W1: [52, -0.02], A: [52, 0], E1: [52, 0.02], E2: [52, 0.06], F1: [52, 0.16],
};
const LOC = { W2: 'Westville', W1: 'Westville', A: 'Middleton', E1: 'Eastham', E2: 'Eastham', F1: 'Farville' };

function register(file) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file);
  db.exec('create table naptan (ATCOCode text, LocalityName text, ParentLocalityName text, lat real, lon real)');
  const ins = db.prepare('insert into naptan values (?,?,?,?,?)');
  for (const [a, [lat, lon]] of Object.entries(LL)) ins.run(a, LOC[a], null, lat, lon);
  db.close();
}

const badge = (x, y, r, label) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="#4477AA" stroke="#fff" stroke-width="0.7"/>\n` +
  `<text x="${x}" y="${y}" font-family="Arial" font-weight="bold" font-size="3" fill="#fff" text-anchor="middle" dominant-baseline="central">${label}</text>`;

function internalSvg(o) {
  const [ax, ay] = o.anchorAt || [100, 110];
  const [lx, ly] = o.labelAt || [180, 110];
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210">',
    '<defs><clipPath id="map"><rect x="6" y="30" width="190" height="160.57"/></clipPath></defs>',
    '<g clip-path="url(#map)">',
    `<path d="M6 ${ay} L196 ${ay}" stroke="#4477AA" stroke-width="1.6" fill="none"/>`,
    '</g>',
    badge(150, ay, 2.4, 'R1'),
    `<rect x="${ax - 1.7}" y="${ay - 1.7}" width="3.4" height="3.4" rx="0.5" fill="#111"/>`,
    `<rect x="${ax - 1}" y="${ay - 1}" width="2.0" height="2.0" rx="0.3" fill="#fff"/>`,
    `<text x="${ax + 2.6}" y="${ay + 1}" font-family="Arial" font-weight="bold" font-size="3.0" fill="#111">Middleton</text>`,
    `<text x="${lx}" y="${ly}" font-family="Arial" font-size="2.7" fill="#111" text-anchor="end">to Eastham</text>`,
    badge(204, 22, 4, 'R1'),
    `<text x="210" y="21.6" font-family="Arial" font-weight="bold" font-size="3.5" fill="#111">Middleton – Westville / Eastham</text>`,
    ...(o.panelR2 ? [badge(204, 30, 4, 'R2'), `<text x="210" y="29.6" font-family="Arial" font-weight="bold" font-size="3.5" fill="#111">Middleton – Farville</text>`] : []),
    '<rect x="0" y="193.57" width="297" height="16.43" fill="#fff" fill-opacity="0.97"/>',
    '</svg>',
  ].join('\n');
}

function externalSvg(o) {
  if (o.emptyExternal) return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210"><rect x="6" y="30" width="80" height="40" rx="2" fill="#ffffff" fill-opacity="0.94" stroke="#ccc" stroke-width="0.4"/><rect x="0" y="193.57" width="297" height="16.43" fill="#fff" fill-opacity="0.97"/></svg>';
  const [bx, by] = o.boxAt || [270, 110];
  const spokes = [
    '<path d="M160 110 L270 110" fill="none" stroke="#4477AA" stroke-width="3.4"/>',
    badge(250, 110, 4, 'R1'),
    `<rect x="${bx - 9}" y="${by - 7.3}" width="18" height="14.6" rx="2.4" fill="#2e8b57" stroke="#1d5f3a" stroke-width="0.5"/>`,
    `<text x="${bx}" y="${by}" font-family="Arial" font-weight="bold" font-size="3.4" fill="#fff" text-anchor="middle" dominant-baseline="central">Eastham</text>`,
  ];
  if (o.r2Spoke) spokes.push(badge(250, 150, 4, 'R2'));
  if (o.strayBadge) spokes.push(badge(230, 150, 4, 'R9'));
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210">',
    ...spokes,
    '<rect x="6" y="30" width="80" height="40" rx="2" fill="#ffffff" fill-opacity="0.94" stroke="#ccc" stroke-width="0.4"/>',
    '<text x="10" y="36" font-family="Arial" font-weight="bold" font-size="4.4" fill="#222">Operators &amp; services</text>',
    badge(13, 40, 2.9, 'R1'),
    ...(o.r2Spoke || o.panelR2 ? [badge(13, 47, 2.9, 'R2')] : []),
    '<rect x="0" y="193.57" width="297" height="16.43" fill="#fff" fill-opacity="0.97"/>',
    '</svg>',
  ].join('\n');
}

function build(o = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'silent-faults-'));
  const s4 = path.join(d, 'S4');
  fs.mkdirSync(s4);
  fs.mkdirSync(path.join(d, '_gtfs'));
  if (!o.noRegister) register(path.join(d, '_gtfs', 'naptan.sqlite'));
  fs.writeFileSync(path.join(s4, 'internal.svg'), internalSvg(o));
  fs.writeFileSync(path.join(s4, 'external.svg'), externalSvg(o));
  const w = (f, v) => fs.writeFileSync(path.join(s4, f), JSON.stringify(v));
  w('routes.json', { anchor: 'A', anchorLabel: 'Middleton' });
  w('intown_cfg.json', { anchor: 'A', coreRadiusKm: 1.2 });
  w('atco2ll.json', LL);
  w('routes_full_atco.json', {
    R1: { directions: [{ name: 'Eastham', stops: ['W2', 'W1', 'A', 'E1', 'E2'] }] },
    R2: { directions: [{ name: 'Farville', stops: ['A', 'E1', 'E2', 'F1'] }] },
  });
  w('routes_intown_atco.json', { R1: ['W1', 'A', 'E1'], R2: ['A', 'E1'] });
  w('build-meta.json', { sheet: 'internal', rotationDeg: 0 });
  return s4;
}
const verdicts = (r) => Object.fromEntries(r.checks.map(c => [c.id, c.verdict]));
const ALL_PASS = { 'wrong-arm': 'pass', 'panel-no-spoke': 'pass', 'spoke-under-panel': 'pass', 'badge-no-panel': 'pass', 'anchor-off-frame': 'pass', 'empty-external': 'pass' };
const onlyFails = (r, id) => assert.deepStrictEqual(verdicts(r), { ...ALL_PASS, [id]: 'fail' });

test('a clean build passes all six, and the wrong-arm check judged its label', () => {
  const r = checkBuild(build());
  assert.deepStrictEqual(verdicts(r), ALL_PASS);
  assert.strictEqual(r.verdict, 'pass');
  assert.strictEqual(r.checks[0].checked, 1);
});

test('wrong-arm: "to Eastham" printed on the west arm fails', () => {
  const r = checkBuild(build({ labelAt: [20, 110] }));
  onlyFails(r, 'wrong-arm');
  assert.match(r.checks[0].findings[0].label, /Eastham/);
});

test('wrong-arm: "to Middleton" pointing off the sheet fails, Middleton being on it', () => {
  const s4 = build();
  const f = path.join(s4, 'internal.svg');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('>to Eastham<', '>to Middleton<'));
  const r = checkBuild(s4);
  onlyFails(r, 'wrong-arm');
  assert.match(r.checks[0].findings[0].how, /^on-sheet/);
});

test('panel-no-spoke: a panel route reaching 11 km with no external badge fails, and passes once it has one', () => {
  onlyFails(checkBuild(build({ panelR2: true })), 'panel-no-spoke');
  assert.deepStrictEqual(verdicts(checkBuild(build({ panelR2: true, r2Spoke: true }))), ALL_PASS);
});

test('spoke-under-panel: a destination box inside the operators panel fails', () => {
  const r = checkBuild(build({ boxAt: [40, 50] }));
  onlyFails(r, 'spoke-under-panel');
  assert.strictEqual(r.checks[2].findings[0].name, 'Eastham');
});

test('badge-no-panel: a spoke badge no panel lists fails', () => {
  const r = checkBuild(build({ strayBadge: true }));
  onlyFails(r, 'badge-no-panel');
  assert.strictEqual(r.checks[3].findings[0].badge, 'R9');
});

test('anchor-off-frame: an anchor under the footer fails, and wrong-arm says it cannot look', () => {
  const r = checkBuild(build({ anchorAt: [100, 200], labelAt: [180, 150] }));
  assert.strictEqual(verdicts(r)['anchor-off-frame'], 'fail');
  assert.strictEqual(verdicts(r)['wrong-arm'], 'blind');
  assert.strictEqual(r.verdict, 'fail');
});

test('empty-external: an external sheet with nothing on it fails', () => {
  const r = checkBuild(build({ emptyExternal: true }));
  assert.strictEqual(verdicts(r)['empty-external'], 'fail');
});

test('no register is blind, never a pass', () => {
  const r = checkBuild(build({ noRegister: true }));
  assert.strictEqual(verdicts(r)['wrong-arm'], 'blind');
  assert.strictEqual(r.verdict, 'blind');
});

test('the CLI exits 0 clean, 1 on a fault, 2 when blind', () => {
  const { spawnSync } = require('node:child_process');
  const cli = path.join(ENGINE_DIR, 'silent_faults.js');
  const run = (s4) => spawnSync(process.execPath, [cli, s4], { encoding: 'utf8' }).status;
  assert.strictEqual(run(build()), 0);
  assert.strictEqual(run(build({ strayBadge: true })), 1);
  assert.strictEqual(run(build({ noRegister: true })), 2);
});

test('panel lines name destinations after the dash, and names compare loosely', () => {
  assert.deepStrictEqual(destinationsOf('Chard – Merriott / Taunton'), ['Merriott', 'Taunton']);
  assert.deepStrictEqual(destinationsOf('Cirencester Town Service'), []);
  assert.strictEqual(normPlace('Merriott (Somerset)'), normPlace('merriott'));
  assert.strictEqual(normPlace('St Ives'), normPlace('Saint Ives'));
});
