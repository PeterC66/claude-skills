// exit_rows.js: design.exitRowsMax, East Farleigh's five stacked "to" rows (buses-data
// plan, the fifth sample, 1 December 2026).
const test = require('node:test');
const assert = require('node:assert');
const { capExitRows } = require('./_engine.js').load('exit_rows.js');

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
