/*
 * note_place — a mapNotes entry that finds its own clear ground (buses-data OA-437, A1).
 *
 * No stored map has a note without a coordinate, so the byte gate runs only the path
 * that is NOT searched; every clause of the search is held here, on a blank page, one
 * at a time: the widest wrap that has a spot wins, a box over reserved space or route
 * ink is refused, the hint decides among clear spots, and "nowhere" is null so the
 * caller can say so instead of dropping the note.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { placeNote, wrapMeasured, placeSearchedNotes, placeNotesInColumn, panelLift } = require('./_engine.js').load('note_place.js');

const FRAME = { x0: 6, y0: 30, x1: 196, y1: 185 };
const hit = (b, o) => !(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]);
// 1 mm per character at any size, so widths are checkable by hand.
const measure = (ln) => ln.length;
const TEXT = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh';           // 8 words of 4, 39 characters

function run(opt = {}) {
  const reserved = opt.reserved || [], ink = opt.ink || [];
  return placeNote({
    text: opt.text || TEXT, size: 2.4, lineGap: 3.24, w: opt.w, near: opt.near, frame: opt.frame || FRAME,
    footerTop: opt.footerTop || 195, measure, step: opt.step || 1,
    overlaps: (b) => reserved.some((o) => hit(b, o)),
    inkCover: (b) => (ink.some((o) => hit(b, o)) ? 1 : 0),
  });
}

test('wrapMeasured breaks on measured width, and a word longer than the width gets its own line', () => {
  assert.deepStrictEqual(wrapMeasured('aaaa bbbb cccc', 9, measure), ['aaaa bbbb', 'cccc']);
  assert.deepStrictEqual(wrapMeasured('aa bbbbbbbbbbbb c', 5, measure), ['aa', 'bbbbbbbbbbbb', 'c']);
});

test('on a blank page the widest wrap wins, so the note is one line', () => {
  const got = run();
  assert.strictEqual(got.lines.length, 1);
  assert.strictEqual(got.width, 120);
});

test('with no hint it goes bottom-left of the frame, above the footer plate', () => {
  const got = run();
  assert.strictEqual(got.x, FRAME.x0 + 1);
  assert.ok(got.y + 1 <= 195 - 2, 'the last line clears the footer plate');
  assert.ok(got.y > 150, 'and it is at the bottom, not the top');
});

test('a hint pulls the note to the nearest clear spot', () => {
  const got = run({ near: { x: 100, y: 60 } });
  assert.ok(Math.abs(got.x - 100) <= 1 && Math.abs(got.y - 60) <= 1, `got ${got.x},${got.y}`);
});

test('reserved space and route ink are both refused, every line of the box being tested', () => {
  const block = [6, 150, 196, 190];                          // the whole bottom strip
  const a = run({ reserved: [block] });
  assert.ok(a.y + 1 < 150, 'reserved space pushes the note above the strip');
  const b = run({ ink: [block] });
  assert.ok(b.y + 1 < 150, 'route ink does the same');
});

test('a wide note that cannot fit narrows until it does, and reports the width that worked', () => {
  // Leave only a 45 mm-wide corridor: 79 characters need the 40 mm wrap, the first that fits it.
  const reserved = [[6, 30, 30, 190], [75, 30, 196, 190]];
  const got = run({ reserved, text: TEXT + ' ' + TEXT });
  assert.ok(got.lines.length > 1);
  assert.ok(got.boxes.every((b) => b[0] >= 30 && b[2] <= 75), 'every line sits in the corridor');
  assert.strictEqual(got.width, 40);
});

test('the footer plate is a floor: the last line ends at least 2 mm above it, even inside the frame', () => {
  const got = run({ footerTop: 100 });
  assert.ok(got.boxes[got.boxes.length - 1][3] <= 98, 'ends above the plate');
});

test('w caps the widest wrap tried', () => {
  assert.strictEqual(run({ w: 20 }).width, 20);
});

test('nowhere clear is null, never a note quietly dropped on top of something', () => {
  assert.strictEqual(run({ reserved: [[0, 0, 300, 300]] }), null);
});

test('one box per line, shaped as mapNotes reserves it', () => {
  const got = run({ w: 20 });
  assert.strictEqual(got.boxes.length, got.lines.length);
  got.boxes.forEach((b, i) => {
    assert.strictEqual(b[0], got.x - 0.4);
    assert.strictEqual(b[3], got.y + i * 3.24 + 1);
  });
});

// ------------------------------------------------- placeSearchedNotes (the call gen_internal makes)
class FakeLabeller {                       // the two methods noteInk uses; records what it was stamped with
  constructor() { FakeLabeller.last = this; this.ink = { cover: (b) => FakeLabeller.cover(b) }; }
  stampSvg(svg, pred) { FakeLabeller.pred = pred; }
}
function searched(opt = {}) {
  const reserved = [], warnings = [];
  FakeLabeller.cover = opt.cover || (() => 0);
  const out = placeSearchedNotes({
    notes: opt.notes || [{ text: TEXT }], frame: FRAME, footerTop: 195, svg: '<svg/>', IR: opt.IR || null, Labeller: FakeLabeller,
    esc: (s) => s.replace(/&/g, '&amp;'), measure, labelBoxes: opt.labelBoxes || [],
    overlaps: (b) => (opt.reserved || []).some((o) => hit(b, o)),
    reserve: (x0, y0, x1, y1, tag) => reserved.push({ b: [x0, y0, x1, y1], tag }), warn: (m) => warnings.push(m),
    later: opt.later, refuse: opt.refuse,
  });
  return { out, reserved, warnings };
}

test('a searched note is drawn as italic text in the same form the claim-phase notes use, and reserved', () => {
  const { out, reserved, warnings } = searched({ notes: [{ text: 'Fish & chips', color: '#123' }] });
  assert.strictEqual(out.length, 1);
  assert.match(out[0], /^<text x="[\d.]+" y="[\d.]+" font-family="Arial" font-size="2.4" font-style="italic" fill="#123" text-anchor="start" stroke="#fff" stroke-width="0.7" paint-order="stroke">Fish &amp; chips<\/text>$/);
  assert.deepStrictEqual(reserved.map((r) => r.tag), ['a map note']);
  assert.match(warnings[0], /placed by search/);
});

test('every placed label is an obstacle, which a claim-phase note could not know', () => {
  const labels = [[6, 150, 196, 190]];
  const { reserved } = searched({ labelBoxes: labels });
  assert.ok(reserved[0].b[3] < 150, 'the note sits above the label strip');
});

test('the second note keeps clear of the first, because the first is reserved as it lands', () => {
  const notes = [{ text: TEXT }, { text: TEXT }];
  const seen = [];
  const r = placeSearchedNotes({
    notes, frame: FRAME, footerTop: 195, svg: '', IR: null, Labeller: FakeLabeller, esc: (s) => s, measure, labelBoxes: seen,
    overlaps: (b) => seen.some((o) => hit(b, o)),
    reserve: (x0, y0, x1, y1) => seen.push([x0, y0, x1, y1]), warn: () => {},
  });
  assert.strictEqual(r.length, 2);
  const ys = r.map((s) => +/y="([\d.]+)"/.exec(s)[1]);
  assert.notStrictEqual(ys[0], ys[1], 'two notes do not share a line');
});

test('the ink probe counts a river and anything but the pale road tiers and white', () => {
  searched();
  const p = FakeLabeller.pred;
  assert.strictEqual(p('#a8d0ee', 3), true, 'a river stroke');
  assert.strictEqual(p('#e4e4e4', 3), false, 'the skeleton road tier');
  assert.strictEqual(p('#fff', 3), false);
  assert.strictEqual(p('#333', 0.5), false, 'a hairline');
});

test('nowhere clear: the note is still drawn, at the hint, and the build says so', () => {
  const { out, warnings } = searched({ reserved: [[0, 0, 300, 300]], notes: [{ text: 'short', near: { x: 50, y: 60 } }] });
  assert.strictEqual(out.length, 1);
  assert.match(out[0], /x="50.00" y="60.00"/);
  assert.match(warnings[0], /no clear ground/);
});

// ------------------------------------------------- `then`: a heading and its lines are ONE block (OA-437 C4)
test('a note with no `then` keeps the offsets i * lineGap it has always had', () => {
  const got = run({ w: 20 });
  got.rows.forEach((r, i) => assert.strictEqual(r.dy, i * 3.24));
});

test('`then` paragraphs are placed with the heading as one block, each wrapped at its own size', () => {
  const got = placeNote({
    text: 'Also serving X:', size: 2.6, lineGap: 3.51, color: '#333',
    then: [{ text: 'aaaa bbbb cccc dddd', size: 2.4 }, { text: 'eeee ffff' }],
    w: 8, frame: FRAME, footerTop: 195, measure, overlaps: () => false, inkCover: () => 0,
  });
  assert.deepStrictEqual(got.lines, ['Also', 'serving', 'X:', 'aaaa', 'bbbb', 'cccc', 'dddd', 'eeee', 'ffff']);
  assert.deepStrictEqual(got.rows.map((r) => r.size), [2.6, 2.6, 2.6, 2.4, 2.4, 2.4, 2.4, 2.6, 2.6]);
  const paraStart = got.rows[3].dy - got.rows[2].dy;
  assert.ok(Math.abs(paraStart - (2.4 * 1.35 + 1.6)) < 1e-9, 'a new paragraph opens PARA_GAP below the last line');
  assert.strictEqual(got.boxes.length, got.rows.length, 'one claim per drawn line');
  assert.strictEqual(got.rows[3].color, '#333', 'a paragraph with no colour takes the heading colour');
});

test('a block is refused where ANY of its lines would sit on something, not just the heading', () => {
  const base = { text: 'Heading', size: 2.4, lineGap: 3.24, then: [{ text: 'body' }], frame: FRAME, footerTop: 195, measure, near: { x: 100, y: 100 }, inkCover: () => 0 };
  const free = placeNote({ ...base, overlaps: () => false });
  const body = free.boxes[1];
  const blocked = placeNote({ ...base, overlaps: (b) => hit(b, [free.x - 5, body[1], free.x + 20, body[3]]) });
  assert.ok(blocked.x !== free.x || blocked.y !== free.y, 'it moved to clear the body line');
});

test('placeSearchedNotes draws every row of a block in its own size and colour, and reserves each', () => {
  const { out, reserved } = searched({ notes: [{ text: 'Head', size: 2.6, color: '#333', then: [{ text: 'line one', color: '#555' }] }] });
  assert.strictEqual(out.length, 2);
  assert.match(out[0], /font-size="2.6" font-style="italic" fill="#333"/);
  assert.match(out[1], /font-size="2.6" font-style="italic" fill="#555"/);
  assert.strictEqual(reserved.length, 2);
});

// ------------------------------------------------- no room in the frame (busmaps March, 4 December 2026)
const BLOCK = { text: 'Also serving X:', size: 2.6, then: [{ text: 'line one', size: 2.4 }, { text: 'line two', size: 2.4 }] };
const yOf = (svg) => Number(/ y="([\d.]+)"/.exec(svg)[1]);

test('the last resort sets the block\'s LAST line on the footer\'s edge, so no line goes under the plate', () => {
  const { out, warnings } = searched({ reserved: [[0, 0, 300, 300]], notes: [BLOCK] });
  assert.strictEqual(out.length, 3);
  assert.ok(Math.abs(yOf(out[2]) - (195 - 2)) < 1e-9, `the last line's baseline is at footerTop - 2, got ${yOf(out[2])}`);
  assert.ok(yOf(out[0]) < yOf(out[2]), 'and the heading is above it');
  assert.match(warnings[0], /no clear ground/);
});

test('the last resort refuses where the caller passes refuse, so an unattended build stops', () => {
  const refused = [];
  const { out, warnings } = searched({ reserved: [[0, 0, 300, 300]], notes: [BLOCK], refuse: (m) => refused.push(m) });
  assert.strictEqual(refused.length, 1);
  assert.match(refused[0], /no clear ground/);
  assert.strictEqual(warnings.length, 0, 'said once, as a refusal');
  assert.strictEqual(out.length, 3, 'and still drawn: a refused sheet is still looked at');
});

test('with a `later` list, a note the frame has no room for is deferred, not drawn', () => {
  const later = [];
  const { out } = searched({ reserved: [[0, 0, 300, 300]], notes: [BLOCK, { text: 'x' }], later });
  assert.strictEqual(out.length, 0);
  assert.strictEqual(later.length, 2);
});

function column(opt = {}) {
  const reserved = [], warnings = [], refused = [];
  const ink = opt.ink || [];
  const out = placeNotesInColumn({
    notes: opt.notes || [BLOCK], column: opt.column || { x0: 200, x1: 290, top: 120, bottom: 193 },
    blocks: (b) => ink.filter((o) => hit(b, o)), frame: FRAME, footerTop: 195, measure,
    esc: (s) => s, reserve: (x0, y0, x1, y1, tag) => reserved.push({ b: [x0, y0, x1, y1], tag }),
    warn: (m) => warnings.push(m), refuse: (m) => refused.push(m),
  });
  return { out, reserved, warnings, refused };
}

test('under the panel the block is set as low as it is clear, its last line on the column\'s bottom', () => {
  const { out, reserved, warnings, refused } = column();
  assert.strictEqual(out.length, 3);
  assert.match(out[0], /x="200.00"/);
  assert.ok(Math.abs(yOf(out[2]) - 193) < 1e-9, `last baseline ${yOf(out[2])}`);
  assert.strictEqual(reserved.length, 3, 'every line is claimed, so the place index stops above it');
  assert.match(warnings[0], /under the Services panel/);
  assert.strictEqual(refused.length, 0);
});

test('under the panel the block climbs past ink in the column, and never above its top', () => {
  const { out } = column({ ink: [[200, 180, 290, 196]] });   // e.g. a QR code at the foot
  const boxBottom = yOf(out[2]) + 1 + 1.2;
  assert.ok(boxBottom <= 180, `the block clears the ink, bottom ${boxBottom}`);
  const none = column({ ink: [[200, 100, 290, 196]] });     // the whole column is taken
  assert.strictEqual(none.refused.length, 1, 'no room anywhere is a refusal');
});

test('under the panel a line wraps to the column width', () => {
  const { out } = column({ notes: [{ text: 'aaaa bbbb cccc', size: 2.4 }], column: { x0: 200, x1: 210, top: 120, bottom: 193 } });
  assert.strictEqual(out.length, 2, '14 characters in a 10 mm column is two lines');
});

test('given the panel, the column runs from under the Key to above the footer, at the panel\'s x', () => {
  const out = placeNotesInColumn({
    notes: [BLOCK], panel: { x: 200, x1: 290, endY: 120 }, blocks: () => [], frame: FRAME, footerTop: 195, measure,
    esc: (s) => s, reserve: () => {}, warn: () => {}, refuse: () => {},
  });
  assert.match(out[0], /x="200.00"/);
  assert.ok(Math.abs(yOf(out[2]) - 193) < 1e-9, 'the last line sits 2 mm above the footer plate');
  const none = placeNotesInColumn({ notes: [], panel: null, blocks: () => [], frame: FRAME, footerTop: 195, measure, esc: (s) => s, reserve: () => {}, warn: () => {} });
  assert.deepStrictEqual(none, [], 'no notes, nothing drawn');
});

// ------------------------------------------------- a Key too long for the note (busmaps Wisbech, 13 December 2026)
// Wisbech's Key ended at 172.5 and the footer plate starts at 187.6: the three-line note needed 8.1 mm and
// the column offered 5, so it went to the last resort and printed over the arrow, the river and "to Peterborough".
const WIS = { text: 'Also serving Wisbech, not on this map:', size: 2.6, w: 70, then: [{ text: 'x'.repeat(50) + ' ' + 'y'.repeat(40), size: 2.4 }] };
const panelCol = (endY, note = WIS) => {
  const refused = [];
  const out = placeNotesInColumn({
    notes: [note], panel: { x: 200, x1: 290, endY }, blocks: () => [], frame: FRAME, footerTop: 187.6, measure,
    esc: (s) => s, reserve: () => {}, warn: () => {}, refuse: (m) => refused.push(m),
  });
  return { out, refused };
};
const lift = (endY, o = {}) => panelLift({ notes: [WIS], panel: () => ({ x: 200, x1: 290, endY }), footerTop: 187.6, measure, ...o });

test('a note that clears the Key by a heading\'s air goes under it, not over the map', () => {
  const { out, refused } = panelCol(172.5);
  assert.deepStrictEqual(refused, []);
  assert.match(out[0], /x="200.00"/);
  assert.ok(yOf(out[0]) >= 172.5 + 5, `the heading keeps its air under the Key, got ${yOf(out[0])}`);
});

test('panelLift says how far the Key must rise, and the note then fits exactly where it ends', () => {
  assert.strictEqual(lift(172.5), 0, 'room enough: the Key is left alone');
  const up = lift(176.5);
  assert.ok(up > 3.5 && up < 5, `got ${up}`);
  assert.strictEqual(panelCol(176.5).refused.length, 1, 'without the lift there is no room');
  assert.strictEqual(panelCol(176.5 - up).refused.length, 0, 'with it there is');
});

test('panelLift counts every deferred note, and draws nothing to learn it when there is none', () => {
  const one = lift(176.5), two = lift(176.5, { notes: [WIS, WIS] });
  assert.ok(two > one + 10, `two notes need two blocks, got ${two} against ${one}`);
  assert.strictEqual(panelLift({ notes: [], panel: () => { throw new Error('drawn'); }, footerTop: 187.6, measure }), 0);
});
