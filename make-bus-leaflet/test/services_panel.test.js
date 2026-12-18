/*
 * services_panel — the sheet's right-hand column.
 *
 * Extracted from gen_internal.js on 2026-08-27 (OA-129 Phase 3). WHAT IS TESTED
 * HERE IS WHAT THE BYTE GATE CANNOT SEE, measured the same day by
 * `npm run gate:branch-coverage -- tools/branch-coverage.services_panel.js`
 * across the 18 committed maps that draw an internal sheet. Nine of its 35
 * labelled branches came back dark, and they are the subject of this file:
 *
 *   panelScale OFF          0 maps — every town runs the type scale, so the whole
 *                           hand-tuned size set the `absent => byte-identical`
 *                           invariant exists to protect is certified by nothing.
 *   layout panelCols        0 maps — an ENTIRE layout, ~30 lines with three guards
 *                           of its own, drawn by no shipped sheet. High Wycombe is
 *                           the only town with a `panelCols` block and it sets
 *                           `panelCorridors` too, which wins the if/else; its
 *                           `panelCols.keyAt` is read, and nothing else in it is.
 *   subFit below the floor  0 maps — the 2.4 mm refusal.
 *   corridorNote:false,     0 maps each — three of the four corridor-note forms.
 *     town wording, and
 *     the no-palette words
 *   keyCols:1               0 maps — the pre-2026-08-24 single column.
 *   footerSafe:false        0 maps — KROW_FIT's early return.
 *   fareNote                0 maps — the highlighted box is drawn by no sheet.
 *
 * The panel WAS a pure sink: it returned nothing, so every assertion here read
 * the lines it appended or the stderr it wrote, both captured by `run()` below.
 * Since 2026-08-30 (OA-078) it also returns `{x, x1, endY}`, because the numbered
 * place index is drawn under it and the bottom of this panel is four different
 * values depending on which list layout ran, whether `frequencyTiers` added rows
 * and whether there is a `fareNote`. The last block in this file is that value,
 * and it is tested against the ink actually emitted rather than against the
 * arithmetic that produced it — which is the only way an endY can be wrong
 * without any of the drawing being wrong.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./_engine.js');
const { drawServicesPanel, minorityNotes, readMinorityNotes } = load('services_panel.js');
const { svgPrimitives } = load('svg_primitives.js');
const FONT = load('font_metrics.js');

// A three-route town, drawn through the REAL svg primitives so badgeXWs and
// badge() behave as they do on a sheet. `pois` earns two Key rows.
const run = (over = {}) => {
  const lines = [];
  const out = (x) => lines.push(x);
  const prim = svgPrimitives({
    out,
    palette: { 1: '#4477AA', 2: '#66CCEE', 3: '#228833' },
    textOn: {},
    badgeLabel: (r) => r,
    font: FONT,
    badgeFit: true,
    editorKeys: false,
  });
  const deps = {
    out, esc: prim.esc, badge: prim.badge, badgeXWs: prim.badgeXWs,
    icon: (cat, x, y) => `<icon cat="${cat}" x="${x}" y="${y}"/>`,
    OV: {},
    RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4,
          internalDesc: undefined },
    DESIGN: {},
    INTDESC: { 1: ['1 Town–Village', 'Mon–Sat'], 2: ['2 Town–Station', 'Mon–Fri'], 3: ['3 Town–Hospital', ''] },
    FONT,
    PANEL_SCALE_ON: true,
    PRINT_SAFE: 5,
    FOOTER_SAFE: true,
    FOOTER_PLATE_TOP: 187.6,
    CORR: null, CPAL: null, laneKey: (r) => r,
    TRIM: { 1: { pts: [[0, 0], [1, 1]] }, 2: { pts: [[0, 0], [1, 1]] }, 3: { pts: [[0, 0], [1, 1]] } },
    panelOrder: ['1', '2', '3'],
    order: ['1', '2', '3'],
    pois: [{ cat: 'shop' }, { cat: 'gp' }],
    FTIER: null,
    FTIER_LABEL: { frequent: 'Frequent — at least every 30 minutes', limited: 'Limited — check times' },
    IR: { stroke: 2.6 },
    ICON_INK: '#444', ICON_SET: 'line',
    ...over,
  };
  const real = process.stderr.write.bind(process.stderr);
  let err = '';
  process.stderr.write = (s) => { err += s; return true; };
  let ret;
  try { ret = drawServicesPanel(deps); } finally { process.stderr.write = real; }
  return { lines, svg: lines.join('\n'), err, ret };
};

// A named text element's font-size, as drawn. The panel is one long string of
// <text> elements, so this is how every size assertion below reads one.
const sizeOf = (svg, words) => {
  const re = new RegExp(`<text[^>]*font-size="([^"]+)"[^>]*>${words}</text>`);
  const m = re.exec(svg);
  assert.ok(m, `no <text> element reading ${JSON.stringify(words)} in the panel`);
  return m[1];
};

// ---------------------------------------------------------------------------
// design.panelScale — 0 of 18 maps turn it off
// ---------------------------------------------------------------------------

test('panelScale off restores the hand-tuned sizes it replaced', () => {
  const on = run({ PANEL_SCALE_ON: true });
  const off = run({ PANEL_SCALE_ON: false });
  // The two section headings are peers and the scale makes them the same size;
  // before it, `Services` was 5 and `Key` was 4.4. That inequality is the whole
  // reason design.panelScale exists, so it is what the off path must restore.
  assert.strictEqual(sizeOf(on.svg, 'Services'), '5');
  assert.strictEqual(sizeOf(on.svg, 'Key'), '5');
  assert.strictEqual(sizeOf(off.svg, 'Services'), '5');
  assert.strictEqual(sizeOf(off.svg, 'Key'), '4.4');
  // Route title 3.5 either way; the subtitle steps 2.9 (scale) -> 2.8 (old).
  assert.strictEqual(sizeOf(on.svg, '1 Town–Village'), '3.5');
  assert.strictEqual(sizeOf(off.svg, '1 Town–Village'), '3.5');
  assert.strictEqual(sizeOf(on.svg, 'Mon–Sat'), '2.9');
  assert.strictEqual(sizeOf(off.svg, 'Mon–Sat'), '2.8');
  // A Key label is 2.9 under the scale and the STRING '3.0' without it — the
  // literal, not the number, because JS renders 3.0 as "3" and that one
  // character failed every byte gate when the key was absent.
  assert.strictEqual(sizeOf(off.svg, 'Supermarket'), '3.0');
});

test('panelScale off steps the list by panelRow and nothing else', () => {
  const { svg } = run({ PANEL_SCALE_ON: false });
  const ys = [...svg.matchAll(/<text x="\d+" y="([\d.]+)"[^>]*font-weight="bold" font-size="3\.5"/g)]
    .map((m) => Number(m[1]));
  assert.strictEqual(ys.length, 3);
  // py starts at 14, +2 for the no-scale nudge, then one panelRow (8) per row;
  // the title baseline sits 0.6mm above the badge centre.
  assert.deepStrictEqual(ys, [23.4, 31.4, 39.4]);
});

// ---------------------------------------------------------------------------
// design.panelCols — an entire layout no committed map reaches
// ---------------------------------------------------------------------------

test('panelCols lays the list out column-major, not row-major', () => {
  const { svg } = run({
    RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, panelCols: { cols: 2, width: 48, row: 6 } },
  });
  const titles = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-weight="bold" font-size="2\.9" fill="#111">([^<]+)</g)]
    .map((m) => ({ x: Number(m[1]), y: Number(m[2]), t: m[3] }));
  assert.strictEqual(titles.length, 3);
  // Three routes over two columns is ceil(3/2)=2 per column: routes 1 and 2 fill
  // column one top-to-bottom, route 3 starts column two at the SAME y as route 1.
  assert.strictEqual(titles[0].t, '1 Town–Village');
  assert.strictEqual(titles[1].t, '2 Town–Station');
  assert.strictEqual(titles[2].t, '3 Town–Hospital');
  assert.strictEqual(titles[0].x, titles[1].x, 'column one shares an x');
  assert.strictEqual(titles[2].x - titles[0].x, 48, 'column two is one width to the right');
  assert.strictEqual(titles[2].y, titles[0].y, 'column-major: row 3 is the top of column two');
  assert.ok(titles[1].y - titles[0].y === 6, 'rows step by panelCols.row');
});

test('panelCols shrinks its badge to the row pitch, and says so at the floor', () => {
  // crow 6 => crow/2-0.5 = 2.5, under the panelBadge-0.6 = 3.4 default.
  const wide = run({ RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, panelCols: { cols: 2, width: 48, row: 6 } } });
  assert.match(wide.svg, /<circle cx="[\d.]+" cy="[\d.]+" r="2\.5"/);
  assert.ok(!/panelCols: row/.test(wide.err), 'a 6mm row clears the floor silently');
  // 3mm is too tight even at the 1.8mm floor: 2*1.8+0.3 = 4.1 > 3.
  const tight = run({ RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, panelCols: { cols: 2, width: 48, row: 3 } } });
  assert.match(tight.svg, /<circle cx="[\d.]+" cy="[\d.]+" r="1\.8"/);
  assert.match(tight.err, /panelCols: row 3mm is too tight even at the 1\.8mm badge floor/);
});

test('panelCols measures a subtitle against its own column, not against the trim', () => {
  // A 48mm column starting at x=200 ends at 248; the print-safe trim is at 292.
  // A subtitle that fits the sheet and not the column must still be shrunk —
  // otherwise column one runs underneath column two.
  const long = 'Mon to Saturday, hourly, via the Industrial Estate and the Hospital';
  const { err, svg } = run({
    RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, panelCols: { cols: 2, width: 48, row: 6 } },
    INTDESC: { 1: ['1 Town–Village', long], 2: ['2 T–S', ''], 3: ['3 T–H', ''] },
  });
  assert.ok(!/BELOW the print floor/.test(err));
  const m = new RegExp(`font-size="([\\d.]+)" fill="#555">${long}<`).exec(svg);
  assert.ok(m, 'the long subtitle is drawn');
  assert.ok(Number(m[1]) < 2.45, `fitted down from 2.45, got ${m[1]}`);
  assert.ok(Number(m[1]) >= 2.4, 'never below the print floor');
});

// ---------------------------------------------------------------------------
// subFit's refusal — 0 of 18 maps reach it
// ---------------------------------------------------------------------------

// Engine 1.2.11: a subtitle the 2.4 mm floor cannot fit takes more lines instead of
// running off the sheet (Ramsey's 301, feed of 18 December 2026, 19.8 mm past the trim).
const subs = (svg) => [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-family="Arial" font-size="([\d.]+)" fill="#555">([^<]*)</g)]
  .map((m) => ({ x: Number(m[1]), y: Number(m[2]), size: Number(m[3]), t: m[4] }));
const titleYs = (svg) => [...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*font-weight="bold" font-size="3\.5"/g)].map((m) => Number(m[1]));
const RAMSEY_301 = 'Mon-Fri · a few journeys a day · also 301S (Tue, Wed, Thu, Sat), 301V &amp; 301X (Tue, Wed, Thu, Sat)';

for (const [layout, RJ] of [['plain', {}], ['grouped by operator', { panelGroups: true, operators: [{ name: 'Dews Coaches', routes: ['1', '2', '3'] }] }]]) {
  test(`a subtitle too long even at the floor wraps inside the trim (${layout} panel)`, () => {
    const huge = RAMSEY_301.replace('&amp;', '&');
    const desc = { 1: ['1 Town–Village', huge], 2: ['2 T–S', 'Mon–Fri'], 3: ['3 T–H', ''] };
    const base = { RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, ...RJ } };
    const one = run({ ...base, INTDESC: { ...desc, 1: ['1 Town–Village', 'Mon–Sat'] } });
    const got = run({ ...base, INTDESC: desc });
    assert.match(got.err, /panel: service 1's subtitle is too long for its column even at the 2\.4mm floor, so it takes [2-9] lines/);
    assert.ok(!/below the 2\.4mm print floor/.test(got.err), 'no line is left below the floor');
    const mine = subs(got.svg).filter((s) => s.y < titleYs(got.svg)[1]);
    assert.ok(mine.length >= 2, `wrapped, got ${JSON.stringify(mine)}`);
    assert.strictEqual(mine.map((s) => s.t).join(' ').replace(/ · /g, ' '), RAMSEY_301.replace(/ · /g, ' '), 'every word kept, in order');
    for (const s of mine) {
      assert.strictEqual(s.size, 2.9, 'set at the row\'s own size, not shrunk');
      assert.ok(s.x + FONT.textWidth(s.t.replace('&amp;', '&'), s.size, false) <= 297 - 5, `"${s.t}" stays inside the trim`);
    }
    assert.ok(!mine.some((s) => /^·|·$/.test(s.t.trim())), 'no line starts or ends on a separator');
    assert.strictEqual(mine[0].t, 'Mon-Fri · a few journeys a day', 'a part no line holds starts a line of its own, so its day list is not split');
    // The rows below move down by the lines added, and the first row does not move.
    const extra = (mine.length - 1) * 2.9 * 1.35;
    const [a, b] = [titleYs(one.svg), titleYs(got.svg)];
    assert.strictEqual(b[0], a[0]);
    assert.ok(Math.abs(b[1] - a[1] - extra) < 1e-9 && Math.abs(b[2] - a[2] - extra) < 1e-9, `rows moved ${b[1] - a[1]}, want ${extra}`);
    assert.ok(got.ret.endY > one.ret.endY, 'and so does the bottom of the panel');
  });
}

test('a subtitle that shrinks above the floor is drawn on one line, as before', () => {
  const long = 'Mon–Sat · via Great Paxton, Little Paxton &amp; Diddington · daytime only';
  const { err, svg } = run({ INTDESC: { 1: ['1 Town–Village', long.replace('&amp;', '&')], 2: ['2 T–S', ''], 3: ['3 T–H', ''] } });
  assert.ok(!/takes \d lines/.test(err));
  const s = subs(svg).find((x) => x.t === long);
  assert.ok(s, 'one line');
  assert.ok(s.size >= 2.4 && s.size <= 2.9);
});

test('a single word wider than the column is shrunk, and refused only below the floor', () => {
  const word = 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogochuchaf'.repeat(3);
  const { err, svg } = run({ INTDESC: { 1: ['1 Town–Village', 'Mon–Sat · ' + word], 2: ['2 T–S', ''], 3: ['3 T–H', ''] } });
  assert.match(err, /takes 2 lines/);
  assert.match(err, /below the 2\.4mm print floor/);
  assert.ok(subs(svg).some((x) => x.t === word && x.size === 2.4));
});

test('a drafted through title too long at any legible size loses the sheet\'s own town', () => {
  const long = 'Bridgwater – Winscombe and Sandford – Weston-super-Mare';
  const desc = { 1: [long, 'Mon–Fri'], 2: ['Plymouth – Yarm – Bristol', ''], 3: ['3 T–H', ''] };
  const draft = run({ INTDESC: desc, RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, subtitleViaOptional: true } });
  assert.match(draft.svg, />Bridgwater – Weston-super-Mare</);
  assert.match(draft.svg, />Plymouth – Yarm – Bristol</, 'a through title that fits keeps all three names');
  assert.strictEqual(draft.err, '', 'and nothing is below the floor');
  const hand = run({ INTDESC: desc, RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4 } });
  assert.ok(hand.svg.includes(`>${long}<`), 'a hand title is left as written');
});

test('a subtitle that fits is not touched at all', () => {
  const { err, svg } = run();
  assert.strictEqual(err, '', 'a comfortable panel is silent');
  assert.strictEqual(sizeOf(svg, 'Mon–Sat'), '2.9');
});

// ---------------------------------------------------------------------------
// the corridor note — one of its four forms is taken by one map, three by none
// ---------------------------------------------------------------------------

const CORRIDOR = {
  CORR: { fam: { 1: ['1', '2'] }, lead: { 1: '1', 2: '1' } },
  laneKey: (r) => ({ 1: '1', 2: '1' }[r] || r),
};
const corridorTown = (rj = {}, over = {}) => run({
  ...CORRIDOR,
  DESIGN: { panelCorridors: true },
  RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, corridorDesc: { 1: ['Village & Station', 'every 20 minutes'] }, ...rj },
  ...over,
});

// The note wraps to the panel width, so it arrives as several <text> elements at
// the column's own x. Joining them back is how any assertion reads its wording.
const noteText = (svg) => [...svg.matchAll(/<text x="200" y="[\d.]+" font-family="Arial" font-size="2\.9" fill="#555">([^<]+)</g)]
  .map((m) => m[1]).join(' ');

test('the corridor note explains the palette only when there IS a palette', () => {
  const withPal = corridorTown({}, { CPAL: { fam: {}, lead: {} } });
  assert.match(noteText(withPal.svg), /routes along the same corridor share a colour\./);
  const noPal = corridorTown();
  assert.match(noteText(noPal.svg), /drawn as one line carrying every number\.$/);
  assert.ok(!/share a colour/.test(noteText(noPal.svg)), 'no palette, no palette sentence');
});

test('corridorNote takes the town wording, and false suppresses it entirely', () => {
  const own = corridorTown({ corridorNote: 'These buses run together through town.' });
  assert.match(own.svg, /These buses run together through town\./);
  assert.ok(!/drawn as one line carrying every number/.test(own.svg));
  const none = corridorTown({ corridorNote: false });
  assert.ok(!/run the same roads through the town/.test(none.svg),
    'corridorNote:false draws no sentence at all');
});

test('a stacked lane hangs its badges above the row and still starts the title at the column x', () => {
  const { svg } = corridorTown();
  const titles = [...svg.matchAll(/<text x="([\d.]+)"[^>]*fill="#111">([^<]+)</g)].map((m) => ({ x: m[1], t: m[2] }));
  // Lane 1 carries routes 1 and 2 and wears corridorDesc; route 3 is its own lane
  // and falls back to internalDesc — with its "3 " prefix dropped, because the
  // badge is drawn beside the title here and would otherwise say the number twice.
  assert.deepStrictEqual(titles.map((t) => t.t), ['Village &amp; Station', 'Town–Hospital']);
  assert.strictEqual(titles[0].x, titles[1].x,
    'a panel is a table: the stacked row and the plain row share one title x');
});

test('the route-number prefix is dropped only under printSafe, and only off a single-service row', () => {
  const on = corridorTown();
  assert.match(on.svg, /fill="#111">Town–Hospital</);
  const off = corridorTown({}, { PRINT_SAFE: null });
  assert.match(off.svg, /fill="#111">3 Town–Hospital</,
    'absent printSafe the title is exactly what internalDesc says');
});

test('a stacked lane with no corridorDesc wears one service\'s words and says so', () => {
  const { err } = corridorTown({ corridorDesc: {} });
  assert.match(err, /no corridorDesc\["1"\] for the 1\/2 lane/);
});

// ---------------------------------------------------------------------------
// the Key
// ---------------------------------------------------------------------------

test('keyCols:1 restores the single column the two-column default replaced', () => {
  const pois = [{ cat: 'shop' }, { cat: 'gp' }, { cat: 'library' }, { cat: 'park' }];
  const one = run({ pois, DESIGN: { keyCols: 1 } });
  const two = run({ pois });
  const xs = (s) => [...s.matchAll(/<icon cat="[a-z]+" x="([\d.]+)"/g)].map((m) => m[1]);
  assert.strictEqual(new Set(xs(one.svg)).size, 1, 'keyCols:1 puts every pictogram at one x');
  assert.strictEqual(new Set(xs(two.svg)).size, 2, 'the default splits four rows over two columns');
});

test('the Key lists only the categories this sheet actually draws', () => {
  const { svg } = run({ pois: [{ cat: 'shop' }, { cat: 'allotments' }] });
  assert.match(svg, /Supermarket</);
  assert.match(svg, /Allotments</);
  assert.ok(!/Doctors \/ GP</.test(svg), 'a category with no POI earns no row');
  // Allotments is appended after the filtered list, not sorted into it.
  assert.ok(svg.indexOf('Supermarket<') < svg.indexOf('Allotments<'));
});

test('OA-340: a pub on the sheet earns a Key row, and no pub earns none', () => {
  // The half that is easy to forget. A symbol nothing explains is a puzzle, and
  // the Key is the only place a reader can find out what the glass means.
  const withPub = run({ pois: [{ cat: 'shop' }, { cat: 'pub' }] });
  assert.match(withPub.svg, /Pub</);
  assert.match(withPub.svg, /<icon cat="pub"/, 'the row carries the real pictogram, not a placeholder');
  // Appended after the always-on rows, like allotments — which is what makes a
  // town that has not opted in render byte-identical.
  assert.ok(withPub.svg.indexOf('Supermarket<') < withPub.svg.indexOf('Pub<'));
  const without = run({ pois: [{ cat: 'shop' }, { cat: 'allotments' }] });
  assert.ok(!/>Pub</.test(without.svg), 'a category with no POI earns no row');
});

test('OA-453: a station on the sheet earns a Key row, after the pub, and no station earns none', () => {
  const withStn = run({ pois: [{ cat: 'shop' }, { cat: 'station' }, { cat: 'pub' }] });
  assert.match(withStn.svg, /Railway station</);
  assert.match(withStn.svg, /<icon cat="station"/, 'the row carries the real pictogram, not a placeholder');
  assert.ok(withStn.svg.indexOf('Pub<') < withStn.svg.indexOf('Railway station<'),
    'appended LAST, so no existing Key row moves on a sheet that opts in to nothing');
  const without = run({ pois: [{ cat: 'shop' }, { cat: 'pub' }] });
  assert.ok(!/Railway station</.test(without.svg), 'a category with no POI earns no row');
});

test('footerSafe:false leaves the Key pitch alone however long the Key is', () => {
  const many = ['shop', 'gp', 'pharmacy', 'library', 'museum', 'leisure', 'school', 'park',
    'industrial', 'community', 'townhall'].map((cat) => ({ cat }));
  const tiers = { FTIER: { frequent: { mm: 3.4 }, limited: { mm: 1.6, dash: '3 2' } },
                  RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, frequency: { 1: 'frequent', 2: 'limited', 3: 'limited' } } };
  const safe = run({ pois: many, ...tiers, FOOTER_SAFE: true, FOOTER_PLATE_TOP: 60 });
  const off = run({ pois: many, ...tiers, FOOTER_SAFE: false, FOOTER_PLATE_TOP: 60 });
  const pitch = (s) => {
    const ys = [...s.matchAll(/<icon cat="[a-z]+" x="[\d.]+" y="([\d.]+)"/g)].map((m) => Number(m[1]));
    return Number((ys[1] - ys[0]).toFixed(2));
  };
  // A plate at 60mm is far too high for eleven pictogram rows plus two tier rows,
  // so the safe build compresses; footerSafe:false never measures and keeps keyRow.
  assert.ok(pitch(safe.svg) < 4.4, `footerSafe on compresses, got ${pitch(safe.svg)}`);
  assert.strictEqual(pitch(off.svg), 4.4, 'footerSafe off keeps routes.json keyRow');
});

test('a tier row is drawn only for a tier a DRAWN route uses', () => {
  const { svg } = run({
    FTIER: { frequent: { mm: 3.4 }, limited: { mm: 1.6, dash: '3 2' } },
    RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, frequency: { 1: 'frequent', 9: 'limited' } },
    order: ['1', '2', '3'],       // route 9 is in `frequency` and is not drawn
  });
  assert.match(svg, /Frequent — at least every 30 minutes/);
  assert.ok(!/Limited — check times/.test(svg),
    'the tier belongs to a service this sheet does not draw, so it earns no row');
});

// ---------------------------------------------------------------------------
// the fare note — drawn by no committed map
// ---------------------------------------------------------------------------

test('the fare note wraps at 38 characters into a box that grows with the lines', () => {
  const { svg } = run({ RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4,
    fareNote: 'Single fares are capped at £2 on every service shown on this map until the end of 2026.' } });
  const box = /<rect x="198" y="([\d.-]+)" width="95" height="([\d.]+)" rx="1.2" fill="#fff4c2"\/>/.exec(svg);
  assert.ok(box, 'the highlighted box is drawn');
  const lines = [...svg.matchAll(/font-size="2\.9" fill="#333">([^<]+)</g)].map((m) => m[1]);
  assert.strictEqual(lines.length, 3);
  for (const l of lines) assert.ok(l.length <= 38, `"${l}" is ${l.length} characters`);
  assert.strictEqual(lines.join(' '),
    'Single fares are capped at £2 on every service shown on this map until the end of 2026.');
  assert.strictEqual(Number(box[2]), lines.length * 3.6 + 6, 'the box height follows the line count');
});

// ---------------------------------------------------------------------------
// a service badged in the panel with no line on the map
// ---------------------------------------------------------------------------

test('a badged service that draws no line is warned about and labelled on the sheet', () => {
  const { err, svg } = run({ TRIM: { 1: { pts: [[0, 0], [1, 1]] }, 2: { pts: [] } } });
  assert.match(err, /panel: service 2 is badged in the Services panel but draws no line/);
  assert.match(err, /panel: service 3 is badged/);
  assert.match(svg, /Mon–Fri · not shown on this map</);
  // Route 3 has no subtitle of its own, so the note stands alone.
  assert.match(svg, /fill="#555">not shown on this map</);
});

test('the not-shown note falls back to the short form, then keeps the subtitle', () => {
  // Measured, not guessed: at 2.9mm in the 82mm a plain row has, this subtitle is
  // 51.1mm, the long note takes it to 82.7 and the short one to 66.9.
  const near = 'Mon–Fri, hourly via the Industrial Estate';
  const short = run({
    TRIM: {},
    INTDESC: { 1: ['1 Town–Village', near], 2: ['2 T–S', ''], 3: ['3 T–H', ''] },
  });
  assert.match(short.svg, new RegExp(`${near} · not shown<`), 'the long form did not fit, the short one did');
  const nothing = run({
    TRIM: {},
    RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, notShownNote: 'x'.repeat(60), notShownNoteShort: 'y'.repeat(60) },
    INTDESC: { 1: ['1 Town–Village', near], 2: ['2 T–S', ''], 3: ['3 T–H', ''] },
  });
  assert.match(nothing.err, /panel: service 1 draws no line, but its row has no room to say so/);
  assert.ok(!/xxx|yyy/.test(nothing.svg), 'neither note is drawn when neither fits');
});

test('subtitleViaOptional: a drafted row loses its via, not its "not shown" (C15, Perranporth)', () => {
  // 100.3 mm as written and 116.1 with the short note; 78.0 without the via and with the long one
  const sub = 'Mon–Fri · via Perranzabuloe & Goonhavern Cross · morning and evening only';
  const rows = { 1: ['1 Town–Village', sub], 2: ['2 T–S', ''], 3: ['3 T–H', ''] };
  const drafted = run({ TRIM: {}, RJ: { subtitleViaOptional: true }, INTDESC: rows });
  assert.match(drafted.svg, /Mon–Fri · morning and evening only · not shown on this map</);
  assert.ok(!/no room to say so/.test(drafted.err));
  const hand = run({ TRIM: {}, INTDESC: rows });
  assert.match(hand.err, /panel: service 1 draws no line, but its row has no room to say so/);
  assert.ok(hand.svg.includes('Goonhavern Cross'), 'a hand row keeps every word');
});

// ---------------------------------------------------------------------------
// the minority workings the drawn line leaves out (buses-data OA-452 item 1)
// ---------------------------------------------------------------------------

// St Neots' 18 as journey_weights.py wrote it on 2026-09-26, cut to what matters:
// the line keeps St Neots and Cambourne, a 7-of-25 working runs by Caxton and
// Eynesbury, a 3-of-25 loop stays inside St Neots, and one journey goes elsewhere.
const JW18 = { 18: {
  'Cambridge to St Neots': { localities: ['Cambourne', 'St Neots'], minority: [
    { stops: ['C1', 'E1'], journeys: 7, of: 25, localities: ['Caxton', 'Eynesbury', 'St Neots'] },
    { stops: ['RS'], journeys: 3, of: 25, localities: ['St Neots'] },
    { stops: ['N1'], journeys: 1, of: 24, localities: ['Newnham'] },
  ] },
  'St Neots to Cambridge': { localities: ['St Neots', 'Cambourne'], minority: [
    { stops: ['E1'], journeys: 4, of: 25, localities: ['Eynesbury'] },
  ] },
} };

test('a working is named by the places the line does not reach, else by its first stop', () => {
  const m = minorityNotes(JW18, { atco2name: { RS: 'Railway Station' } });
  assert.strictEqual(m[18].long, 'some journeys via Caxton, Eynesbury & Railway Station');
  // One journey is not "some journeys"; it is left to stderr's count, not the sheet.
  assert.ok(!/Newnham/.test(m[18].long));
  assert.deepStrictEqual(m[18].runs.map((u) => u.journeys), [7, 3, 4]);
});

test('routes.json minorityNote replaces the words, or silences a route', () => {
  assert.strictEqual(minorityNotes(JW18, { override: { 18: 'some journeys via Eynesbury' } })[18].long,
    'some journeys via Eynesbury');
  assert.strictEqual(minorityNotes(JW18, { override: { 18: false } }), null);
  assert.strictEqual(minorityNotes(null), null, 'no journey_weights.json, nothing to say');
});

test('readMinorityNotes reads the build folder, and intown_cfg journeyWeights:false silences it', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'minority-'));
  try {
    assert.strictEqual(readMinorityNotes(d, {}), null, 'no journey_weights.json, nothing to say');
    fs.writeFileSync(path.join(d, 'journey_weights.json'), JSON.stringify(JW18));
    assert.ok(!fs.existsSync(path.join(d, 'minority.json')), 'nothing to say, no sidecar');
    assert.match(readMinorityNotes(d, { atco2name: { RS: 'Railway Station' } })[18].long, /Caxton, Eynesbury & Railway Station$/);
    const side = JSON.parse(fs.readFileSync(path.join(d, 'minority.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(side), ['18'], 'the sidecar names the route');
    assert.match(side[18].long, /^some journeys via .*Eynesbury/);
    assert.strictEqual(side[18].short, 'some journeys vary');
    assert.strictEqual(side[18].runs, undefined, 'only the words travel, not the workings');
    fs.writeFileSync(path.join(d, 'intown_cfg.json'), JSON.stringify({ journeyWeights: false }));
    assert.strictEqual(readMinorityNotes(d, {}), null, 'the S2 drop is off, so are the words');
    assert.ok(!fs.existsSync(path.join(d, 'minority.json')), 'a stale sidecar is unlinked when the words go');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the panel row says it, falls back to the short form, and CONTROL: absent means byte-identical', () => {
  const MINORITY = { 1: { long: 'some journeys via Caxton', short: 'some journeys vary',
    runs: [{ words: ['Caxton'], journeys: 7, of: 25 }] } };
  const on = run({ MINORITY });
  assert.match(on.svg, /Mon–Sat · some journeys via Caxton</);
  assert.match(on.err, /panel: service 1 — some journeys via Caxton \(7 of 25: Caxton\)/);
  const long = { 1: { ...MINORITY[1], long: 'some journeys via ' + 'Little Gransden, '.repeat(8) + 'Eynesbury' } };
  assert.match(run({ MINORITY: long }).svg, /Mon–Sat · some journeys vary</);
  assert.strictEqual(run({ MINORITY: null }).svg, run().svg);
});

// ---------------------------------------------------------------------------
// endY — where the panel finished (OA-078). The index block is drawn under it.
// ---------------------------------------------------------------------------

// The lowest baseline of anything the panel actually emitted. Read off the ink,
// not recomputed from the layout constants: a test that repeats the arithmetic
// agrees with the code by construction and cannot catch the code being wrong.
// The sheet writes many coordinates through toFixed(2), so the ink is quantised
// to a hundredth of a millimetre and endY is not. Compare at that resolution.
const ROUND = 0.01;
const lowestInk = (svg) => {
  let low = -Infinity;
  for (const m of svg.matchAll(/<(?:text|path|rect)\b[^>]*?\sy="([-\d.]+)"/g)) low = Math.max(low, +m[1]);
  for (const m of svg.matchAll(/<path\b[^>]*\sd="M[-\d.]+ ([-\d.]+)/g)) low = Math.max(low, +m[1]);
  return low;
};

test('the panel reports the column it drew in and the y it finished at', () => {
  const r = run();
  assert.ok(r.ret && typeof r.ret === 'object', 'drawServicesPanel returned nothing');
  assert.strictEqual(r.ret.x, 200, 'the default panel column starts at x=200');
  assert.strictEqual(r.ret.x1, 292, 'PRINT_SAFE 5 puts the far edge at 297-5');
  assert.ok(r.ret.endY > 0 && r.ret.endY < 187.6, `endY ${r.ret.endY} is not inside the panel`);
});

test('endY is at or below the last thing the panel drew, and not far below it', () => {
  const r = run();
  const ink = lowestInk(r.svg);
  assert.ok(r.ret.endY >= ink - ROUND,
    `endY ${r.ret.endY} is ABOVE the last ink at ${ink} — the index would be drawn on top of the Key`);
  assert.ok(r.ret.endY - ink < 6,
    `endY ${r.ret.endY} is ${(r.ret.endY - ink).toFixed(1)}mm below the last ink at ${ink} — that is wasted panel`);
});

test('endY follows the FREQUENCY TIER rows, which are drawn after the pictograms', () => {
  const without = run();
  const withTiers = run({ FTIER: { frequent: { mm: 4 }, limited: { mm: 1.6, dash: '2 2' } },
                          RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, internalDesc: undefined,
                                frequency: { 1: 'frequent', 2: 'limited', 3: 'frequent' } } });
  assert.ok(withTiers.ret.endY > without.ret.endY,
    'the tier rows extend the panel and endY did not move');
  assert.ok(withTiers.ret.endY >= lowestInk(withTiers.svg) - ROUND,
    'endY is above the last tier row');
});

test('...and the FARE NOTE, which is drawn after those', () => {
  const plain = run();
  const fare = run({ RJ: { panelRow: 8, keyRow: 4.4, panelBadge: 4, internalDesc: undefined,
                           fareNote: 'A single fare is capped at three pounds until the end of the year.' } });
  assert.ok(fare.ret.endY > plain.ret.endY, 'the fare note extends the panel and endY did not move');
  assert.ok(fare.ret.endY >= lowestInk(fare.svg) - ROUND, 'endY is above the fare note');
});

// ---------------------------------------------------------------------------
// rhythm — the heading spacing, exported so a second caller cannot invent one
// ---------------------------------------------------------------------------

/* WHY THIS IS TESTED HERE AND NOT WHERE IT IS USED. The numbered place index
 * (OA-078) draws a third section heading below this panel, in gen_internal.js,
 * and its first cut spaced it by hand — 1.8 mm from the heading's baseline to
 * the first entry's, which is the entry's cap-height and nothing else, so the
 * heading sat closer to its list than the list's rows sat to each other. Peter
 * found it on the shipped sheets. The fix was to export the formula rather than
 * re-derive it, and what can silently rot after that is the EXPORT: a `rhythm`
 * whose gapDown is not the one the panel itself uses would put the index on a
 * rhythm of its own again, and every byte gate would stay green because the
 * panel's own ink would be unchanged.
 *
 * So the assertion is not "gapDown returns 5.71". It is that the exported
 * formula reproduces, from the emitted ink, the spacing the panel gives its OWN
 * Key heading. Break the formula and this fails; change the formula deliberately
 * and the panel moves with it, which is the whole point of sharing it. */

// The baseline of the first row of a section, read off the drawn <text>.
const baselineOf = (svg, words) => {
  const m = new RegExp(`<text[^>]*\\by="([-\\d.]+)"[^>]*>${words}</text>`).exec(svg);
  assert.ok(m, `no <text> reading ${JSON.stringify(words)} in the panel`);
  return +m[1];
};

test('the panel hands out the heading rhythm it uses itself', () => {
  const r = run();
  const R = r.ret.rhythm;
  assert.ok(R && typeof R.gapDown === 'function', 'drawServicesPanel returned no rhythm');
  for (const k of ['CAP', 'DESC', 'AIR_BELOW_HEAD', 'AIR_ABOVE_HEAD']) {
    assert.strictEqual(typeof R[k], 'number', `rhythm.${k} is missing`);
  }
  // Arial's real proportions and the panel's own air, stated so a silent edit shows up.
  assert.strictEqual(R.CAP, 0.72);
  assert.strictEqual(R.DESC, 0.21);
  assert.strictEqual(R.AIR_BELOW_HEAD, 3.2);
  assert.strictEqual(R.AIR_ABOVE_HEAD, 5.0);
  assert.ok(Math.abs(R.gapDown(3.4, R.AIR_BELOW_HEAD, 2.5 * R.CAP) - 5.714) < 0.001,
    'gapDown is no longer from*DESC + air + rise');
});

test('...and the Key heading on the drawn sheet really is that far above its first row', () => {
  // The panel's own instance of the thing the index reuses. `Supermarket` is the
  // first pictogram row of the fixture's Key, and RISE_KEY is what its symbol
  // stands above the baseline — the pictogram, not the cap-height, because the
  // pictogram is what the eye reads as the top of the row.
  const r = run();
  const R = r.ret.rhythm;
  const head = baselineOf(r.svg, 'Key');
  const row1 = baselineOf(r.svg, 'Supermarket') - 1;      // the row's text sits at ky+1
  const RISE_KEY = Math.max(2.9 * R.CAP, 2.0 + 1);
  const want = R.gapDown(5.0, R.AIR_BELOW_HEAD, RISE_KEY) - 1;   // KFIRST's own -1
  assert.ok(Math.abs((row1 - head) - want) < 0.01,
    `Key heading to first row is ${(row1 - head).toFixed(2)}mm, the exported rhythm says ${want.toFixed(2)}mm`);
});

test('a heading is further from its first row than the rows are from each other', () => {
  // The property Peter actually reported, stated as a rule rather than a number:
  // a heading closer to its list than the list's own pitch reads as the first
  // item of the list. True of the Key here, and it is what the place index broke.
  // keyCols:1, because the fixture's two Key rows sit SIDE BY SIDE in the default
  // two columns and their pitch is therefore zero. The premise assertion below
  // caught that on the first run, which is what it is for.
  const r = run({ DESIGN: { keyCols: 1 } });
  const head = baselineOf(r.svg, 'Key');
  const row1 = baselineOf(r.svg, 'Supermarket');
  const row2 = baselineOf(r.svg, 'Doctors / GP');
  const pitch = row2 - row1;
  assert.ok(pitch > 0, 'premise: the Key has at least two rows in ONE column');
  assert.ok((row1 - head) > pitch,
    `heading sits ${(row1 - head).toFixed(2)}mm above its first row but the rows are ${pitch.toFixed(2)}mm apart`);
});

// ---------------------------------------------------------------------------
// design.anchorEndsKey — the routes that end at the anchor (Chatteris, 13 Dec 2026)
// ---------------------------------------------------------------------------
// No end badge is drawn within 8 mm of the anchor, so a route ending there has no mark
// at all; Chatteris's T7 and 303 ran into East Park Street and the sheet never said so.

test('the anchor row names the routes that end there, in panel order, under the Key', () => {
  const { svg } = run({ ANCHOR_ENDS: { label: 'East Park Street', routes: ['1', '3'] } });
  assert.match(svg, />1 and 3 start and finish here<\/text>/);
  const one = run({ ANCHOR_ENDS: { label: 'East Park Street', routes: ['2'] } }).svg;
  assert.match(one, />2 starts and finishes here<\/text>/);
  const three = run({ ANCHOR_ENDS: { label: 'East Park Street', routes: ['1', '2', '3'] } }).svg;
  assert.match(three, />1, 2 and 3 start and finish here<\/text>/);
});

test('the anchor row draws a square the anchor check cannot take for the anchor', () => {
  // silent_faults.js anchorOf(): a 3.4 mm #111 square followed by a 2 mm white one IS the anchor.
  const { svg } = run({ ANCHOR_ENDS: { label: 'East Park Street', routes: ['1'] } });
  const sq = [...svg.matchAll(/<rect [^>]*width="([\d.]+)" height="[\d.]+" rx="0.5" fill="#111"\/>/g)].map((m) => +m[1]);
  assert.deepStrictEqual(sq, [3.2]);
});

test('no route ending at the anchor, or no key, draws no row and moves nothing', () => {
  const base = run().svg;
  assert.strictEqual(run({ ANCHOR_ENDS: { label: 'East Park Street', routes: [] } }).svg, base);
  assert.strictEqual(run({ ANCHOR_ENDS: null }).svg, base);
});

test('the anchor row sits below the line-weight rows, not on them', () => {
  const FTIER = { 'all-day': {}, limited: {} };
  const RJ = { panelRow: 8, keyRow: 4.4, panelBadge: 4, frequency: { 1: 'all-day', 2: 'limited', 3: 'limited' } };
  const { svg } = run({ FTIER, RJ, ANCHOR_ENDS: { label: 'East Park Street', routes: ['1'] } });
  const yOf = (words) => +new RegExp(`<text x="[\\d.]+" y="([\\d.]+)"[^>]*>${words}</text>`).exec(svg)[1];
  assert.ok(yOf('1 starts and finishes here') > yOf('Limited — check times') + 2, 'below the last tier row, a row apart');
});

// ------------------------------------------------- KEY_LIFT: the Key closes up for a note under it (busmaps Wisbech)
const POIS8 = ['shop', 'gp', 'pharmacy', 'hospital', 'library', 'museum', 'theatre', 'cinema'].map((cat) => ({ cat }));
test('KEY_LIFT raises the end of the Key by at least what was asked, and no row is lost', () => {
  const plain = run({ pois: POIS8 }), up = run({ pois: POIS8, KEY_LIFT: 2 });
  assert.ok(up.ret.endY <= plain.ret.endY - 2, `${plain.ret.endY} -> ${up.ret.endY}`);
  assert.strictEqual(up.lines.length, plain.lines.length);
  assert.strictEqual(run({ pois: POIS8, KEY_LIFT: 0 }).svg, plain.svg, 'nothing asked, nothing moved');
});
test('KEY_LIFT never sets the pictograms closer than 3.6 mm: past that the Key is left as it was', () => {
  const plain = run({ pois: POIS8 }), up = run({ pois: POIS8, KEY_LIFT: 9 });
  assert.strictEqual(up.svg, plain.svg);
});
