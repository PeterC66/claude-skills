/*
 * anchor_mark.js — the mark at the town's anchor stop (design.anchorMark, engine 1.2.18).
 *
 * The black square was drawn on every town and explained in the Key only where a route
 * starts and finishes there (design.anchorEndsKey). Peter read the 1.2.17 contact sheets
 * on 22 December 2026: 27 of 33 towns had a square nothing explained, most of them at an
 * ordinary stop (Telham's "Crowhurst Park", Liversedge's "Flush"). He chose: the square
 * only where the Key explains it.
 *
 * design.anchorMark:"explained" keeps the square where a route ends at it or the stop is
 * a bus station by name, and the Key says which. Anywhere else the stop is an ordinary
 * dot, on its line like any other, with its name beside it. Absent, the square is always
 * drawn and every sheet is byte-identical.
 *
 * silent_faults.js anchorOf() measures its bearings from this mark, and knows the dot as
 * a stop dot drawn immediately before the anchor's own name. Keep the two next to each other.
 */
'use strict';

const nameText = (x, y, label, esc) =>
  `<text x="${x+2.6}" y="${y+1.0}" font-family="Arial" font-weight="bold" font-size="3.0" fill="#111" stroke="#fff" stroke-width="0.7" paint-order="stroke">${esc(label)}</text>`;

const anchorSquare = (x, y, label, esc) => [
  `<rect x="${x-1.7}" y="${y-1.7}" width="3.4" height="3.4" rx="0.5" fill="#111"/>`,
  `<rect x="${x-1.0}" y="${y-1.0}" width="2.0" height="2.0" rx="0.3" fill="#fff"/>`,
  nameText(x, y, label, esc)].join('\n');

const tickSvg = ([x, y]) => `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="0.8" fill="#fff" stroke="#555" stroke-width="0.4"/>`;

/* The nearest point of any drawn line to the stop, or the stop itself when no line is
 * within REACH of it: past that the dot would run into the name, which starts 2.6 mm right. */
const REACH = 2;
function onLine(p, lines) {
  let best = p, d = REACH;
  for (const l of lines) for (let i = 1; i < l.length; i++) {
    const [a, b] = [l[i - 1], l[i]], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
    const q = [a[0] + t * dx, a[1] + t * dy], e = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (e < d) { d = e; best = q; }
  }
  return best;
}

/* What the Key calls a bus station, or null. "Rail Freight Interchange" (Collingtree) is a
 * warehouse estate, and "Bus Station Road" is a street. */
function stationWords(label) {
  const s = String(label || ''), notStreet = '(?!\\s+(?:road|street|lane|way|approach|close|drive)\\b)';
  if (new RegExp('\\bbus\\s*(?:station|stn)\\b' + notStreet, 'i').test(s)) return 'Bus station';
  if (/\bfreight\b/i.test(s)) return null;
  return new RegExp('\\binterchange\\b' + notStreet, 'i').test(s) ? 'Bus interchange' : null;
}

/* The sheet with its square settled, once the terminus pass has said who ends there.
 * ONE STOP, ONE DOT. The stop's own tick is on the first route's lane, which on a wide road
 * is under the name, and where that route's one drawn line does not pass the stop it is at
 * the nearest point of it: 33 mm away at Kidlington, 72 mm at Little Melton. A named dot
 * must be at its stop, so the tick goes and the dot takes its place. */
function settleAnchor(svg, { on, sq, tick, lines, label, esc, ends }) {
  if (!on || !sq || ends || stationWords(label)) return svg;
  if (tick) svg = svg.replace(tickSvg(tick), '');
  return svg.replace(anchorSquare(sq[0], sq[1], label, esc), () => tickSvg(onLine(sq, lines || [])) + '\n' + nameText(sq[0], sq[1], label, esc));
}

module.exports = { anchorSquare, stationWords, settleAnchor, onLine };
