'use strict';
/*
 * named_stops.js — the name beside a drawn stop's dot (routes.json `namedStops`, engine 1.2.22).
 *
 * The internal sheet names its anchor, the ends of its routes, streets and landmarks, and no
 * other stop. St Ives' park and ride, where most of its passengers from outside the town get
 * on, was one more plain dot (Peter, 30 December 2026). draft_town.py lists every drawn stop
 * NaPTAN calls a park and ride: `namedStops: [{ label, stops: [ATCO, ...] }]`, one entry for
 * one place however many stops it has.
 *
 * CONTRACT. `nameStops({ named, ticks, LAB, Labeller, svg, colours, out, reserve, placeLabel })`
 * prints one name an entry, at the drawn dot nearest the middle of that entry's drawn dots.
 * `ticks` is ATCO -> [x, y] of the dots on the sheet, so a stop with no dot gets no name.
 * Absent or empty, nothing is printed and the sheet is byte-identical.
 *
 * IT IS SEATED BEFORE THE STREET NAMES AND THE BADGES, not with the other point labels, which
 * are placed last. Queued with those, St Ives' found every spot taken, most of them by the box
 * round "Cambridgeshire Guided Busway", which runs aslant beside the very stop. So the labeller
 * is asked here, over the route lines drawn so far and the space claimed so far, for a spot off
 * every line (`maxInk`), and what it takes is reserved, and barred to the leader lines of the
 * labels placed after it: Nether Poppleton's ran one through "Rawcliffe Bar Park and Ride". With no such spot the name joins the
 * other point labels, which can number it in the place index.
 */
function nameStops({ named, ticks, LAB, Labeller, svg, colours, out, reserve, placeLabel }) {
  const lines = new Set(Object.values(colours || {}).map(v => String(v).toLowerCase()));
  for (const n of named || []) {
    const at = [...new Set(n.stops || [])].map(a => ticks[a]).filter(Boolean);
    if (!n.label || !at.length) continue;
    const mid = [0, 1].map(i => at.reduce((s, p) => s + p[i], 0) / at.length);
    const far = p => Math.hypot(p[0] - mid[0], p[1] - mid[1]);
    const [x, y] = at.reduce((a, b) => (far(b) < far(a) ? b : a));
    const own = [x - 1, y - 1, x + 1, y + 1], ask = { id: 'stop:' + n.stops[0], priority: 15 };
    if (LAB) {
      const T = new Labeller({ page: LAB.page, frame: LAB.frame, bounds: LAB.frame }).stampSvg(svg, stroke => lines.has(stroke));
      T.hard = LAB.hard; T.printed = LAB.printed;
      T.add({ ...ask, at: [x, y], own, text: n.label, size: 2.7, fill: '#111', maxInk: 0.02 });
      const [got] = T.solve();
      if (got.placed) { out(T.svg()); reserve(...got.b, 'the "' + n.label + '" stop name'); LAB.printed.push(got.b); continue; }
    }
    placeLabel(x, y, n.label, 2.7, '#111', false, null, own, ask);
  }
}

module.exports = { nameStops };
