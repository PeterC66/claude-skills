// exit_rows.js: design.exitRowsMax, East Farleigh's five stacked "to" rows (buses-data
// plan, the fifth sample, 1 December 2026).
const test = require('node:test');
const assert = require('node:assert');
const { capExitRows, mergeSharedExits, orderRowsByInk } = require('./_engine.js').load('exit_rows.js');

const row = (label, ...rs) => ({ label, ms: rs.map(r => ({ r })) });
const eastFarleigh = () => [row('Tunbridge Wells', '6', '7'), row('Pembury', '6X'), row('Five Oak Green', '506'),
  row('Larkfield', '554'), row('Kings Hill', '588')];

test('East Farleigh: five rows become three, the last "Five Oak Green, Larkfield & more"', () => {
  const g = capExitRows(eastFarleigh(), 3);
  assert.deepStrictEqual(g.map(x => [x.label, x.ms.map(m => m.r)]), [
    ['Tunbridge Wells', ['6', '7']], ['Pembury', ['6X']], ['Five Oak Green, Larkfield & more', ['506', '554', '588']]]);
});

test('the rows kept are the ones most routes share, in the order they were met', () => {
  const g = capExitRows([row('A', '1'), row('B', '2', '3'), row('C', '4'), row('D', '5')], 2);
  assert.deepStrictEqual(g.map(x => x.label), ['B', 'A, C & more']);
});

test('two merged names are joined with "&", and an unlabelled row adds no name', () => {
  assert.deepStrictEqual(capExitRows([row('A', '1', '2'), row('B', '3'), row(null, '4')], 2).map(x => x.label), ['A', 'B']);
  assert.deepStrictEqual(capExitRows([row('A', '1', '2'), row('B', '3'), row('C', '4')], 2).map(x => x.label), ['A', 'B & C']);
});

test('CONTROL: absent, too small or not exceeded, the rows are left exactly as they were', () => {
  for (const max of [undefined, 1, 2.5, '3', 5]) assert.deepStrictEqual(capExitRows(eastFarleigh(), max), eastFarleigh());
});

// Streetly on engine 1.2.10's first build: the 998 rides in the 78/77/998 ribbon, so its cut
// fell beside the 77's, 8.6 mm from the 937 and 997, and "to Birmingham" printed twice in
// two crowded boxes (silent fault edge-crowd). The cut points are the sheet's own, in mm.
const ev = (r, x, label, gap) => ({ r, cut: { p: [x, 187.5] }, label, gap });
const streetly = () => [[ev('77', 92.3, 'to Sutton Coldfield'), ev('998', 101.5, 'to Birmingham')],
                        [ev('937', 104.9, 'to Birmingham'), ev('997', 106.2, 'to Birmingham')]];
const routes = cs => cs.map(c => c.map(m => m.r));
const inRibbon = r => ['78', '77', '998', '937', '997'].includes(r);

test('Streetly: two clusters printing "to Birmingham" 8.6 mm apart, one with a ribbon route, are one exit', () => {
  assert.deepStrictEqual(routes(mergeSharedExits(streetly(), { styled: inRibbon, dist: 7 })), [['77', '998', '937', '997']]);
});

test('CONTROL: no styled route, different captions, too far apart or a gap device: nothing merges', () => {
  const same = cs => routes(cs);
  assert.deepStrictEqual(same(mergeSharedExits(streetly(), { styled: () => false, dist: 7 })), same(streetly()));
  const other = streetly(); other[1].forEach(m => { m.label = 'to Walsall'; });
  assert.deepStrictEqual(same(mergeSharedExits(other, { styled: inRibbon, dist: 7 })), same(other));
  const far = streetly(); far[1].forEach(m => { m.cut.p[0] += 10; });
  assert.deepStrictEqual(same(mergeSharedExits(far, { styled: inRibbon, dist: 7 })), same(far));
  const gap = streetly(); gap[1].push(ev('997', 106, 'to Birmingham', true));
  assert.deepStrictEqual(same(mergeSharedExits(gap, { styled: inRibbon, dist: 7 })), same(gap));
});

// Engine 1.2.14 (buses-data plan item 21): Forton's rows read in the reverse order to the
// lanes under them. A row across a north-south exit reads in the lanes' order, west to east.
test('orderRowsByInk: a row over a vertical exit takes the order of the ribbon lanes beneath it', () => {
  const m = (r, x) => ({ r, cut: { p: [x, 100] } });
  const ink = { 40: [[[10, 90], [10, 110]]], 41: [[[11, 90], [11, 110]]], 42: [[[12, 90], [12, 110]]] };
  const g = [{ label: 'Lancaster', ms: [m('42', 11), m('41', 11), m('40', 11)] }];
  orderRowsByInk(g, { dx: 0, dy: 1, ink });
  assert.deepStrictEqual(g[0].ms.map(x => x.r), ['40', '41', '42']);
  const h = [{ label: 'Lancaster', ms: [m('42', 11), m('40', 11)] }];
  orderRowsByInk(h, { dx: 1, dy: 0.2, ink });
  assert.deepStrictEqual(h[0].ms.map(x => x.r), ['42', '40'], 'a horizontal exit is left alone');
  const far = { 40: [[[30, 90], [30, 110]]] };
  const k = [{ label: 'L', ms: [m('40', 12), m('41', 11)] }];
  orderRowsByInk(k, { dx: 0, dy: 1, ink: far });
  assert.deepStrictEqual(k[0].ms.map(x => x.r), ['41', '40'], 'ink over 4 mm away: the cut\'s own x');
});
