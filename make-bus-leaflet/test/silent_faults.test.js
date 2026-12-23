'use strict';
/*
 * silent_faults.js — each of its checks against a synthetic build, drawn in the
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

const badge = (x, y, r, label, fill = '#4477AA') =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="#fff" stroke-width="0.7"/>\n` +
  `<text x="${x}" y="${y}" font-family="Arial" font-weight="bold" font-size="3" fill="#fff" text-anchor="middle" dominant-baseline="central">${label}</text>`;

// A four-character key as svg_primitives.js badge() draws it under design.badgeFit:
// a stadium as tall as the disc, rx half its height (Mepal's ZIP2, fifth sample).
const pill = (x, y, r, label, fill = '#4477AA') =>
  `<rect x="${(x - 1.4 * r).toFixed(2)}" y="${(y - r).toFixed(2)}" width="${(2.8 * r).toFixed(2)}" height="${(2 * r).toFixed(2)}" rx="${r}" fill="${fill}" stroke="#fff" stroke-width="0.7"/>
` +
  `<text x="${x}" y="${y}" font-family="Arial" font-weight="bold" font-size="${r}" fill="#fff" text-anchor="middle" dominant-baseline="central">${label}</text>`;

// Tarleton and Hesketh Bank's length (buses-data plan, fourth sample, 30 Nov 2026)
const LONG_NAME = 'Middleton and Westville Bank';

function internalSvg(o) {
  const B = o.pill ? pill : badge;
  const [ax, ay] = o.anchorAt || [100, 110];
  const [lx, ly] = o.labelAt || [180, 110];
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210">',
    '<defs><clipPath id="map"><rect x="6" y="30" width="190" height="160.57"/></clipPath></defs>',
    `<text x="6" y="16" font-family="Arial" font-weight="bold" font-size="11" fill="#4477AA">Buses within ${o.longName ? LONG_NAME : 'Middleton'}</text>`,
    '<g clip-path="url(#map)">',
    `<path d="M6 ${ay} L196 ${ay}" stroke="#4477AA" stroke-width="1.6" fill="none"/>`,
    ...(o.panelR2 && !o.undrawnR2 ? [`<path d="M${ax} ${ay + 6} L196 ${ay + 6}" stroke="#ee6677" stroke-width="1.6" fill="none"/>`] : []),
    ...(o.undrawnR2 ? [`<path d="M100 230 L150 240" stroke="#ee6677" stroke-width="1.6" fill="none"/>`] : []),
    '</g>',
    ...(o.doubledName ? ['<text x="60" y="80" font-family="Arial" font-style="italic" font-size="4" text-anchor="middle" fill="#7fb0d8">Railway</text>',
                         '<text x="60" y="80" font-family="Arial" font-style="italic" font-size="4" text-anchor="middle" fill="#7fb0d8">Halton Curve</text>'] : []),
    ...(o.edgeLabel ? ['<text x="190" y="60" font-family="Arial" font-size="2.7" fill="#111">to Worksop</text>'] : []),
    ...(o.crowd ? Array.from({ length: o.crowd }, (_, i) => `<circle cx="${12 + 4.5 * i}" cy="185" r="2.6" fill="#228833"/>`) : []),
    B(150, ay, 2.4, 'R1'),
    ...(o.dot ? [`<circle cx="${ax}" cy="${ay}" r="0.8" fill="#fff" stroke="#555" stroke-width="0.4"/>`] : [
      `<rect x="${ax - 1.7}" y="${ay - 1.7}" width="3.4" height="3.4" rx="0.5" fill="#111"/>`,
      `<rect x="${ax - 1}" y="${ay - 1}" width="2.0" height="2.0" rx="0.3" fill="#fff"/>`]),
    `<text x="${ax + 2.6}" y="${ay + 1}" font-family="Arial" font-weight="bold" font-size="3.0" fill="#111"${o.dot ? ' stroke="#fff" stroke-width="0.7"' : ''}>Middleton</text>`,
    `<text x="${lx}" y="${ly}" font-family="Arial" font-size="2.7" fill="#111" text-anchor="end">to Eastham</text>`,
    ...(o.endBadge ? [B(lx + 4, ly - 1, 2.4, 'R1')] : []),   // the exit row's badge beside its caption (end-caption)
    '<text x="200" y="14" font-family="Arial" font-weight="bold" font-size="5" fill="#222">Services</text>',
    B(204, 22, 4, 'R1'),
    `<text x="210" y="21.6" font-family="Arial" font-weight="bold" font-size="3.5" fill="#111">${o.longTitle ? 'Middleton – Westville / Eastham / Newcastle upon Tyne' : 'Middleton – Westville / Eastham'}</text>`,
    ...(o.panelR2 ? [B(204, 30, 4, 'R2', '#ee6677'), `<text x="210" y="29.6" font-family="Arial" font-weight="bold" font-size="3.5" fill="#111">${o.inwardR2 ? 'Farville – Middleton' : 'Middleton – Farville'}</text>`] : []),
    ...(o.undrawnR2 && o.saysNotShown ? ['<text x="210" y="33" font-family="Arial" font-size="2.8" fill="#555">Mon-Fri · not shown on this map</text>'] : []),
    ...(o.index ? ['<text x="204" y="100" font-family="Arial" font-weight="bold" font-size="3.4" fill="#111">Numbered on the map</text>',
                   ...o.index.map((t, i) => `<text x="210" y="${105 + 3.4 * i}" font-family="Arial" font-size="2.5" fill="#222">${t}</text>`)] : []),
    '<rect x="0" y="193.57" width="297" height="16.43" fill="#fff" fill-opacity="0.97"/>',
    '</svg>',
  ].join('\n');
}

function externalSvg(o) {
  const B = o.pill ? pill : badge;
  if (o.emptyExternal) return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210"><rect x="6" y="30" width="80" height="40" rx="2" fill="#ffffff" fill-opacity="0.94" stroke="#ccc" stroke-width="0.4"/><rect x="0" y="193.57" width="297" height="16.43" fill="#fff" fill-opacity="0.97"/></svg>';
  const [bx, by] = o.boxAt || [270, 110];
  // The hub box as gen_external_radial.js draws it (#111, rx 2.6); R1's badge where
  // o.r1At puts it, on its own spoke by default (badge-off-arm).
  const [r1x, r1y] = o.r1At || [250, 110];
  const spokes = [
    '<rect x="140" y="104" width="20" height="12" rx="2.6" fill="#111" stroke="#000" stroke-width="0.5"/>',
    '<path d="M160 110 L270 110" fill="none" stroke="#4477AA" stroke-width="3.4"/>',
    B(r1x, r1y, 4, 'R1'),
    `<rect x="${bx - 9}" y="${by - 7.3}" width="18" height="14.6" rx="2.4" fill="#2e8b57" stroke="#1d5f3a" stroke-width="0.5"/>`,
    `<text x="${bx}" y="${by}" font-family="Arial" font-weight="bold" font-size="3.4" fill="#fff" text-anchor="middle" dominant-baseline="central">Eastham</text>`,
  ];
  if (o.r2Spoke) spokes.push(B(250, 150, 4, 'R2'));
  if (o.strayBadge) spokes.push(B(230, 150, 4, 'R9'));
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210">',
    `<text x="10" y="17" font-family="Arial" font-weight="bold" font-size="11" fill="#4477AA">Buses from ${o.longName ? LONG_NAME : 'Middleton'} to nearby places</text>`,
    ...spokes,
    '<rect x="6" y="30" width="80" height="40" rx="2" fill="#ffffff" fill-opacity="0.94" stroke="#ccc" stroke-width="0.4"/>',
    '<text x="10" y="36" font-family="Arial" font-weight="bold" font-size="4.4" fill="#222">Operators &amp; services</text>',
    B(13, 40, 2.9, 'R1'),
    ...(o.r2Spoke || o.panelR2 ? [B(13, 47, 2.9, 'R2')] : []),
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
  w('routes.json', { anchor: 'A', anchorLabel: 'Middleton', town: 'Middleton', ...(o.dot ? { design: { anchorMark: 'explained' } } : {}), external: [{ route: 'R1', label: 'Eastham' }],
    ...(o.drafted ? { internalRoads: { terminiLiteral: true, termini: { R1: o.swapEnds ? { start: 'Westville', end: 'Eastham' } : { start: 'Eastham', end: 'Westville' } } } } : {}) });
  w('intown_cfg.json', { anchor: 'A', coreRadiusKm: 1.2 });
  w('atco2ll.json', o.loop ? { ...LL, N1: [52.015, 0], N2: [52.015, 0.01], A2: [52.001, 0.003] } : LL);
  w('routes_full_atco.json', {
    R1: { directions: [{ name: 'Eastham', stops: ['W2', 'W1', 'A', 'E1', 'E2'] }] },
    R2: { directions: [{ name: 'Farville', stops: ['A', 'E1', 'E2', 'F1'] }] },
    ...(o.loop ? { R1: { directions: [{ name: 'Eastham', stops: ['W2', 'W1', 'A', 'N1', 'N2', 'A2', 'E1', 'E2'] }] } } : {}),
  });
  // A drafted R1 is drawn from Eastham's side in, westwards; `waysOut` are the roads its journeys leave by.
  if (o.drafted) {
    const R1 = { directions: [{ name: 'Westville', stops: ['E2', 'E1', 'A', 'W1', 'W2'] }] };
    if (o.waysOut) R1.ways = o.waysOut.map(way => way.map(s => LL[s]));
    if (o.bothWays) R1.directions.push({ name: 'Eastham', stops: ['W2', 'W1', 'A', 'E1', 'E2'] });
    w('routes_full_atco.json', { R1 });
    if (!o.noPaths) w('routes_paths.json', { routes: { R1: { pts: [0.05, 0.04, 0.03, 0.02, 0.01, 0, -0.01, -0.02, -0.03].map(x => [52, x]),
      ...(o.endBadge ? { stopT: { E1: { i: 3, t: 0 }, A: { i: 5, t: 0 }, W1: { i: 7, t: 0 } } } : {}) } } });
  }
  // end-caption measures to the frame the generator drew, fitted to the stops whose codes
  // start like the anchor's, here the anchor alone: with `endBadge` it falls back to the
  // reach round the anchor, which takes in a line long enough to have two ends
  if (!o.endBadge) w('routes_intown_atco.json', { R1: ['W1', 'A', 'E1'], R2: ['A', 'E1'] });
  w('build-meta.json', { sheet: 'internal', rotationDeg: 0 });
  // S2's streets (cut-off, engine 1.2.14): one road along the town's line of stops, and
  // with `farBank` a second, R3's, 1.1 km north across a river, joined to the first by a
  // bridge at `bridgeLon` (none: no road across at all).
  const ways = [road(1, 52, -0.07, 0.17)];
  if (o.farBank) {
    ways.push(road(1000, 52.01, -0.03, 0.19));   // 56 nodes: a piece big enough to snap to
    if (o.bridgeLon != null) ways.push({ type: 'way', tags: { highway: 'primary' }, nodes: [1 + Math.round((o.bridgeLon + 0.07) / 0.004), 1000 + Math.round((o.bridgeLon + 0.03) / 0.004)],
      geometry: [{ lat: 52, lon: o.bridgeLon }, { lat: 52.01, lon: o.bridgeLon }] });
    const full = JSON.parse(fs.readFileSync(path.join(s4, 'routes_full_atco.json'), 'utf8'));
    full.R3 = { directions: [{ name: 'Northbank', stops: ['N3', 'N4'] }] };
    w('routes_full_atco.json', full);
    w('atco2ll.json', { ...JSON.parse(fs.readFileSync(path.join(s4, 'atco2ll.json'), 'utf8')), N3: [52.01, -0.004], N4: [52.01, 0.004] });
  }
  w('_roads_osm.json', { elements: ways });
  if (!o.noPaths && !fs.existsSync(path.join(s4, 'routes_paths.json')))
    w('routes_paths.json', { routes: { R1: { pts: [[52, -0.06], [52, 0.06]] }, ...(o.farBank ? { R3: { pts: [[52.01, -0.01], [52.01, 0.01]] } } : {}) } });
  return s4;
}
// a straight street of nodes 0.004 degrees apart, ids from `id0`
function road(id0, lat, lon0, lon1) {
  const n = Math.round((lon1 - lon0) / 0.004) + 1;
  return { type: 'way', tags: { highway: 'residential' }, nodes: Array.from({ length: n }, (_, i) => id0 + i),
    geometry: Array.from({ length: n }, (_, i) => ({ lat, lon: +(lon0 + i * 0.004).toFixed(6) })) };
}
const verdicts = (r) => Object.fromEntries(r.checks.map(c => [c.id, c.verdict]));
const ALL_PASS = { 'wrong-arm': 'pass', 'panel-no-spoke': 'pass', 'spoke-under-panel': 'pass', 'badge-no-panel': 'pass', 'anchor-off-frame': 'pass', 'empty-external': 'pass', 'inward-exit': 'pass',
  'end-caption': 'pass', 'cut-off': 'pass', 'straight-line': 'pass',
  'text-over-text': 'pass', 'panel-undrawn': 'pass', 'text-clipped': 'pass', 'index-duplicate': 'pass', 'edge-crowd': 'pass',
  'badge-off-arm': 'pass' };
const onlyFails = (r, id) => assert.deepStrictEqual(verdicts(r), { ...ALL_PASS, [id]: 'fail' });

test('a clean build passes every check, and the wrong-arm check judged its label', () => {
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

test('panel-no-spoke: a row that says the bus only comes in owes no spoke (Worthington 961)', () => {
  assert.deepStrictEqual(verdicts(checkBuild(build({ panelR2: true, inwardR2: true }))), ALL_PASS);
});

test('pill badges are read like discs: a pill sheet passes every check, and a missing spoke still fails (Mepal, East Hanney)', () => {
  assert.deepStrictEqual(verdicts(checkBuild(build({ pill: true }))), ALL_PASS);
  onlyFails(checkBuild(build({ pill: true, panelR2: true })), 'panel-no-spoke');
  assert.deepStrictEqual(verdicts(checkBuild(build({ pill: true, panelR2: true, r2Spoke: true }))), ALL_PASS);
  onlyFails(checkBuild(build({ pill: true, strayBadge: true })), 'badge-no-panel');
  onlyFails(checkBuild(build({ pill: true, panelR2: true, r2Spoke: true, undrawnR2: true })), 'panel-undrawn');
});

test('spoke-under-panel: a destination box inside the operators panel fails', () => {
  const r = checkBuild(build({ boxAt: [40, 50], r1At: [106, 86] }));   // the badge on the line to its moved box
  onlyFails(r, 'spoke-under-panel');
  assert.strictEqual(r.checks[2].findings[0].name, 'Eastham');
});

test('badge-no-panel: a spoke badge no panel lists fails', () => {
  const r = checkBuild(build({ strayBadge: true }));
  onlyFails(r, 'badge-no-panel');
  assert.strictEqual(r.checks[3].findings[0].badge, 'R9');
});

test('an anchor drawn as a dot (design.anchorMark) is found: nothing goes blind, and its two faults still fail', () => {
  assert.deepStrictEqual(verdicts(checkBuild(build({ dot: true }))), ALL_PASS);
  assert.strictEqual(verdicts(checkBuild(build({ dot: true, anchorAt: [100, 200], labelAt: [180, 150] })))['anchor-off-frame'], 'fail');
  assert.strictEqual(verdicts(checkBuild(build({ dot: true, labelAt: [30, 110] })))['wrong-arm'], 'fail');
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

// ---- the third sample's round (buses-data plan, 30 November 2026) ---------------
test('wrong-arm: a loop that leaves the reach and comes back before leaving for X passes', () => {
  // R1 loops 1.7 km north of the anchor and back, then leaves east for Eastham.
  // Taking the loop's first stop as THE arm put Eastham's stops on a north arm and
  // failed a true east "to Eastham" (Malmesbury's 99 and C62).
  assert.deepStrictEqual(verdicts(checkBuild(build({ loop: true }))), ALL_PASS);
  onlyFails(checkBuild(build({ loop: true, labelAt: [20, 110] })), 'wrong-arm');
});

test('text-over-text: two names printed at one spot fail (Frodsham)', () => {
  const r = checkBuild(build({ doubledName: true }));
  onlyFails(r, 'text-over-text');
  const f = r.checks.find(x => x.id === 'text-over-text').findings[0];
  assert.deepStrictEqual([f.a, f.b], ['Railway', 'Halton Curve']);
});

test('panel-undrawn: a panel route whose line is all off the frame fails, and passes once its row says so (Siddick)', () => {
  onlyFails(checkBuild(build({ panelR2: true, r2Spoke: true, undrawnR2: true })), 'panel-undrawn');
  assert.deepStrictEqual(verdicts(checkBuild(build({ panelR2: true, r2Spoke: true, undrawnR2: true, saysNotShown: true }))), ALL_PASS);
});

test('text-clipped: a panel title off the page fails (Spennymoor), and so does a label across the frame', () => {
  onlyFails(checkBuild(build({ longTitle: true })), 'text-clipped');
  onlyFails(checkBuild(build({ edgeLabel: true })), 'text-clipped');
});

test('text-clipped: a long place name runs the internal title under the panel and the external title off the page (Tarleton and Hesketh Bank)', () => {
  const c = checkBuild(build({ longName: true })).checks.find(x => x.id === 'text-clipped');
  assert.strictEqual(c.verdict, 'fail');
  assert.deepStrictEqual(c.findings.map(f => f.sheet), ['internal', 'external']);
  assert.match(c.findings[0].why, /runs into "Services"/);
  assert.match(c.findings[1].why, /off the page/);
  onlyFails(checkBuild(build({ longName: true })), 'text-clipped');
});

test('index-duplicate: two numbered places shortened to one text fail (Market Harborough)', () => {
  onlyFails(checkBuild(build({ index: ['Market Harborough Leisure Cen…', 'Market Harborough Leisure Cen…'] })), 'index-duplicate');
  assert.deepStrictEqual(verdicts(checkBuild(build({ index: ['Leisure Centre', 'Leisure Centre Playing Fields'] }))), ALL_PASS);
});

test('index-duplicate: a map note under the index is not read as its rows (Houghton Regis, engine 1.2.12)', () => {
  // the note's lines carry a white halo; two of them wrapped onto the same "December 2026"
  const note = (y) => `<text x="210" y="${y}" font-family="Arial" font-size="2.4" font-style="italic" fill="#555" stroke="#fff" stroke-width="0.7" paint-order="stroke">December 2026</text>`;
  const s4 = build({ index: ['Leisure Centre', 'Southfield Primary'] });
  const f = path.join(s4, 'internal.svg'), plate = '<rect x="0" y="193.57"';
  const svg = fs.readFileSync(f, 'utf8');
  assert.ok(svg.includes(plate));
  fs.writeFileSync(f, svg.replace(plate, `${note(120)}\n${note(126)}\n${plate}`));
  assert.deepStrictEqual(verdicts(checkBuild(s4)), ALL_PASS);
});

test('edge-crowd: eight marks in one 40 x 12 mm edge strip fail, seven pass (Yeadon, Wrecclesham)', () => {
  onlyFails(checkBuild(build({ crowd: 8 })), 'edge-crowd');
  assert.deepStrictEqual(verdicts(checkBuild(build({ crowd: 7 }))), ALL_PASS);
});

// ---- Ramsey's X31 (17 December 2026): a one-way loop drawn along its way in -------
test('inward-exit: "to Eastham" on a road the bus only comes in by fails, though wrong-arm passes it', () => {
  const r = checkBuild(build({ drafted: true, waysOut: [['A', 'W1', 'W2']] }));
  onlyFails(r, 'inward-exit');
  const c = r.checks.find(x => x.id === 'inward-exit');
  assert.deepStrictEqual([c.findings[0].route, c.findings[0].label, c.exits], ['R1', 'to Eastham', 1]);
});

test('inward-exit: one journey leaving by that road makes the caption true', () => {
  const r = checkBuild(build({ drafted: true, waysOut: [['A', 'W1', 'W2'], ['A', 'E1', 'E2']] }));
  assert.deepStrictEqual(verdicts(r), ALL_PASS);
  assert.strictEqual(r.checks.find(x => x.id === 'inward-exit').exits, 1);
});

test('inward-exit: a build with no `ways` is judged on its directions', () => {
  onlyFails(checkBuild(build({ drafted: true })), 'inward-exit');
  assert.deepStrictEqual(verdicts(checkBuild(build({ drafted: true, bothWays: true }))), ALL_PASS);
});

test('inward-exit: a drafted sheet with no drawn line to measure is blind, never a pass', () => {
  assert.strictEqual(verdicts(checkBuild(build({ drafted: true, waysOut: [['A', 'E1', 'E2']], noPaths: true })))['inward-exit'], 'blind');
});

// badge-off-arm (engine release 4): Kidlington's Oxford spoke ran its last badges through
// the hub, 700 under it and OX7 out on the Banbury arm (buses-data plan item 18).
test('badge-off-arm: a badge beyond the hub, on no spoke that carries it, fails', () => {
  onlyFails(checkBuild(build({ r1At: [120, 110] })), 'badge-off-arm');
});
test('badge-off-arm: a badge under the hub box fails', () => {
  const r = checkBuild(build({ r1At: [152, 110] }));
  assert.strictEqual(verdicts(r)['badge-off-arm'], 'fail');
  assert.match(r.checks.find(c => c.id === 'badge-off-arm').findings[0].why, /under the hub/);
});
test('badge-off-arm: a badge in a row beside its own line passes', () => {
  assert.deepStrictEqual(verdicts(checkBuild(build({ r1At: [240, 118.6] }))), ALL_PASS);
});

// CUT-OFF (engine 1.2.14, buses-data plan item 21): Flushing and Owston Ferry drew buses on
// the far bank of water as the town's. The real sheets are proved in
// tools/prove-red-silent-faults.js; here, R3 runs 1.1 km north of the anchor.
test('cut-off: a route on a far bank with no road across fails', () => {
  const c = checkBuild(build({ farBank: true })).checks.find(x => x.id === 'cut-off');
  assert.strictEqual(c.verdict, 'fail');
  assert.deepStrictEqual(c.findings.map(f => [f.route, f.byRoadKm]), [['R3', null]]);
});

test('cut-off: across a bridge far downstream it still fails; a bridge by the centre passes', () => {
  const far = checkBuild(build({ farBank: true, bridgeLon: 0.15 })).checks.find(x => x.id === 'cut-off');
  assert.strictEqual(far.verdict, 'fail');
  assert.ok(far.findings[0].byRoadKm > 15, `round by the bridge, got ${far.findings[0].byRoadKm} km`);
  assert.strictEqual(checkBuild(build({ farBank: true, bridgeLon: 0 })).checks.find(x => x.id === 'cut-off').verdict, 'pass');
});

// STRAIGHT-LINE (engine 1.2.17): Downside's 216 crossed the sheet as a straight line 30 km long.
// The town's one street runs along latitude 52, so a join along it is on a road and one north is not.
const joined = (from, to, edge = null) => {
  const s4 = build();
  fs.writeFileSync(path.join(s4, 'routes_paths.json'), JSON.stringify({ routes: { R1: { pts: [[52, -0.06], from, to], edges: [7, edge] } } }));
  return checkBuild(s4).checks.find(x => x.id === 'straight-line');
};
test('straight-line: a join no road runs beside fails, and the same line on a matched road does not', () => {
  const c = joined([52, 0], [52.008, 0.004]);
  assert.strictEqual(c.verdict, 'fail');
  assert.ok(c.findings[0].route === 'R1' && c.findings[0].offRoadKm > 0.7, JSON.stringify(c.findings));
  assert.strictEqual(joined([52, 0], [52.008, 0.004], 9).verdict, 'pass');
});
test('straight-line: a short join along a real street, or one far outside the frame, passes', () => {
  assert.strictEqual(joined([52, 0], [52, 0.012]).verdict, 'pass');
  assert.strictEqual(joined([52.1, 0], [52.12, 0]).verdict, 'pass');
});
test('straight-line: a long join fails for the kilometre it shows, though a street runs beside it', () => {
  const c = joined([52, -0.01], [52, 0.05]);
  assert.strictEqual(c.verdict, 'fail');
  assert.ok(c.findings[0].longKm > 4 && c.findings[0].offRoadKm < 0.05, JSON.stringify(c.findings));
});
test('straight-line: no streets from S2 is blind, never a pass', () => {
  const s4 = build();
  fs.rmSync(path.join(s4, '_roads_osm.json'));
  assert.strictEqual(checkBuild(s4).checks.find(x => x.id === 'straight-line').verdict, 'blind');
});

test('destinationsOf: a circular row names the place it comes round from', () => {
  assert.deepStrictEqual(load('silent_faults.js').destinationsOf('Circular from Hanley'), ['Hanley']);
  assert.deepStrictEqual(load('silent_faults.js').destinationsOf('Circular via Teversal'), []);
});

test('cut-off: no streets from S2 is blind, never a pass', () => {
  const s4 = build();
  fs.unlinkSync(path.join(s4, '_roads_osm.json'));
  assert.strictEqual(checkBuild(s4).checks.find(x => x.id === 'cut-off').verdict, 'blind');
});

// END-CAPTION (engine 1.2.14, buses-data plan item 21): Holywell Row's 956 printed "to Bury
// St Edmunds" at the end its Bury journeys do not leave by. A drafted R1 is drawn from
// Eastham's side, so termini.start is the east end, where "to Eastham" is printed.
test('end-caption: "to Eastham" at the end the Eastham journeys leave by passes', () => {
  const c = checkBuild(build({ drafted: true, bothWays: true, endBadge: true })).checks.find(x => x.id === 'end-caption');
  assert.strictEqual(c.verdict, 'pass');
  assert.strictEqual(c.checked, 1, 'the caption was judged, not skipped');
});

test('end-caption: the same caption the config puts at the other end fails', () => {
  const c = checkBuild(build({ drafted: true, bothWays: true, endBadge: true, swapEnds: true })).checks.find(x => x.id === 'end-caption');
  assert.strictEqual(c.verdict, 'fail');
  assert.deepStrictEqual([c.findings[0].route, c.findings[0].label, c.findings[0].side, c.findings[0].leaves], ['R1', 'to Eastham', 'end', 'start']);
});
